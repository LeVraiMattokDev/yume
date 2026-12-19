import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { DaemonEvent, Message, MessagePart, PendingApproval, QueuedMessage, SendDelivery, SendResult, Thread, TurnUsage } from "@yume/protocol";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { ApprovalDecision, ApprovalRequest, ProviderEvent, StoredAttachment, YumeMcpAccess } from "./providers/types.ts";
import { newId, type Store } from "./store.ts";

/** Bus d'événements interne : le serveur WebSocket s'y abonne pour diffuser aux clients. */
export class EventBus extends EventEmitter<{ event: [DaemonEvent] }> {
  publish(event: DaemonEvent) {
    this.emit("event", event);
  }
}

export class RpcError extends Error {
  constructor(
    readonly code: "bad_request" | "not_found" | "conflict" | "provider_error",
    message: string,
  ) {
    super(message);
  }
}

export interface AttachmentInput {
  name: string;
  mime: string;
  dataBase64: string;
}

export interface TurnRunnerOptions {
  /** Dossier de données du daemon (pièces jointes sous `attachments/<thread>/`). */
  dataDir: string;
  /** Accès au serveur MCP de Yume pour un thread donné (null si désactivé). */
  yumeMcp?: (threadId: string) => YumeMcpAccess | null;
}

interface ActiveTurn {
  turnId: string;
  ctrl: AbortController;
  assembler: MessageAssembler;
  pending: Map<string, (d: ApprovalDecision) => void>;
  approvals: Map<string, PendingApproval>;
  /** Fin du tour décidée par Yume pour enchaîner sur un message « steer ». */
  steered: boolean;
  done: Promise<void>;
}

interface QueueEntry extends QueuedMessage {
  inputs: AttachmentInput[];
}

/** Catégories d'outils qui peuvent modifier l'arbre de travail : on prévient le panneau Git. */
const TOUCHES_GIT = new Set(["edit", "command"]);

/**
 * Orchestration d'un tour : message utilisateur → provider → message assistant streamé.
 * Traduit les ProviderEvents en messages persistés et en ThreadEvents normalisés.
 * Gère aussi les pièces jointes, l'injection MCP, les approbations et le dossier temporaire du tour.
 */
export class TurnRunner {
  private readonly running = new Map<string, ActiveTurn>();
  private readonly queues = new Map<string, QueueEntry[]>();
  /** Threads dont le prochain message en file va partir (entre deux tours). */
  private readonly draining = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly providers: ProviderRegistry,
    private readonly bus: EventBus,
    private readonly opts: TurnRunnerOptions,
  ) {}

  isRunning(threadId: string) {
    return this.running.has(threadId);
  }

  /** Tour en cours, ou message en file sur le point de partir. */
  isBusy(threadId: string) {
    return this.running.has(threadId) || this.draining.has(threadId);
  }

  interrupt(threadId: string): boolean {
    const turn = this.running.get(threadId);
    if (!turn) return false;
    turn.ctrl.abort();
    return true;
  }

  interruptAll() {
    for (const turn of this.running.values()) turn.ctrl.abort();
  }

  /** Attend la fin du tour en cours sur ce thread (résout tout de suite s'il n'y en a pas). */
  waitForIdle(threadId: string): Promise<void> {
    return this.running.get(threadId)?.done ?? Promise.resolve();
  }

  /**
   * Demande d'approbation pour le tour en cours d'un thread : ajoute une carte au message assistant
   * et attend la réponse de l'utilisateur (`respondApproval`). Refus automatique si le tour s'arrête.
   */
  requestApproval(threadId: string, req: ApprovalRequest): Promise<ApprovalDecision> {
    const turn = this.running.get(threadId);
    if (!turn) return Promise.resolve("deny");
    const requestId = newId("apr");
    const cwd = this.store.getThread(threadId)?.cwd ?? "";
    const title = relativeTitle(req.title, cwd);
    turn.assembler.upsertApproval({ kind: "approval", requestId, toolName: req.toolName, title, input: req.input, status: "pending" });
    this.store.saveMessage(turn.assembler.message);
    this.store.appendEvent(threadId, turn.turnId, "approval.requested", { requestId, ...req });
    turn.approvals.set(requestId, { threadId, turnId: turn.turnId, requestId, toolName: req.toolName, title, input: req.input, createdAt: Date.now() });
    return new Promise<ApprovalDecision>((resolve) => {
      const settle = (decision: ApprovalDecision, status: "allowed" | "denied" | "expired") => {
        if (!turn.pending.delete(requestId)) return;
        turn.approvals.delete(requestId);
        turn.ctrl.signal.removeEventListener("abort", onAbort);
        turn.assembler.setApprovalStatus(requestId, status);
        this.store.saveMessage(turn.assembler.message);
        this.store.appendEvent(threadId, turn.turnId, "approval.resolved", { requestId, status });
        resolve(decision);
      };
      const onAbort = () => settle("deny", "expired");
      turn.pending.set(requestId, (d) => settle(d, d === "allow" ? "allowed" : "denied"));
      turn.ctrl.signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Demandes d'approbation en attente, pour un thread ou pour tous. */
  listApprovals(threadId?: string): PendingApproval[] {
    const turns = threadId ? [this.running.get(threadId)].filter((t): t is ActiveTurn => !!t) : [...this.running.values()];
    return turns.flatMap((t) => [...t.approvals.values()]).sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * Envoi d'un message, que le thread soit libre ou non. Libre : le tour démarre.
   * Occupé : "auto"/"queue" le mettent en file, "steer" interrompt le tour et repart avec ce message, "now" refuse.
   */
  submit(threadId: string, text: string, attachments: AttachmentInput[] = [], delivery: SendDelivery = "now"): SendResult {
    const turn = this.running.get(threadId);
    if (!turn) return { status: "started", ...this.send(threadId, text, attachments) };
    if (delivery === "now") throw new RpcError("conflict", "Un tour est déjà en cours sur ce thread");
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread introuvable");
    if (thread.archivedAt) throw new RpcError("conflict", "Ce thread est clôturé");
    if (!text.trim() && !attachments.length) throw new RpcError("bad_request", "Message vide");
    const entry: QueueEntry = {
      id: newId("que"),
      threadId,
      text,
      attachments: attachments.map((a) => ({ name: a.name, mime: a.mime, size: Math.floor((a.dataBase64.length * 3) / 4) })),
      createdAt: Date.now(),
      inputs: attachments,
    };
    const queue = this.queues.get(threadId) ?? [];
    if (delivery === "steer") queue.unshift(entry);
    else queue.push(entry);
    this.queues.set(threadId, queue);
    this.publishQueue(threadId);
    if (delivery === "steer") {
      turn.steered = true;
      turn.ctrl.abort();
    }
    return { status: "queued", queueId: entry.id, position: queue.indexOf(entry) + 1 };
  }

  queue(threadId: string): QueuedMessage[] {
    return (this.queues.get(threadId) ?? []).map(({ inputs: _inputs, ...m }) => m);
  }

  dequeue(threadId: string, queueId: string): boolean {
    const queue = this.queues.get(threadId);
    const index = queue?.findIndex((m) => m.id === queueId) ?? -1;
    if (!queue || index < 0) return false;
    queue.splice(index, 1);
    if (!queue.length) this.queues.delete(threadId);
    this.publishQueue(threadId);
    return true;
  }

  /**
   * « Envoyer maintenant » un message de la file : il passe en tête et redirige le tour en cours
   * (ou part tout de suite si le thread est libre). Les pièces jointes sont conservées.
   */
  promote(threadId: string, queueId: string): boolean {
    const queue = this.queues.get(threadId);
    const index = queue?.findIndex((m) => m.id === queueId) ?? -1;
    if (!queue || index < 0) return false;
    const [entry] = queue.splice(index, 1);
    queue.unshift(entry!);
    this.publishQueue(threadId);
    const turn = this.running.get(threadId);
    if (turn) {
      turn.steered = true;
      turn.ctrl.abort();
    } else if (!this.draining.has(threadId)) this.drain(threadId);
    return true;
  }

  /** Vide la file (thread clôturé ou supprimé). */
  clearQueue(threadId: string) {
    if (!this.queues.delete(threadId)) return;
    this.publishQueue(threadId);
  }

  /** Envoie le message suivant de la file si le thread est libre. */
  private drain(threadId: string) {
    this.draining.delete(threadId);
    if (this.running.has(threadId)) return;
    const queue = this.queues.get(threadId);
    const next = queue?.shift();
    if (!queue || !next) return;
    if (!queue.length) this.queues.delete(threadId);
    this.publishQueue(threadId);
    try {
      this.send(threadId, next.text, next.inputs);
    } catch (err) {
      console.error("[turns] envoi depuis la file", err);
    }
  }

  private publishQueue(threadId: string) {
    this.bus.publish({ type: "thread.queue", threadId, queue: this.queue(threadId) });
  }

  respondApproval(threadId: string, requestId: string, decision: ApprovalDecision): boolean {
    const resolve = this.running.get(threadId)?.pending.get(requestId);
    if (!resolve) return false;
    resolve(decision);
    return true;
  }

  send(threadId: string, text: string, attachments: AttachmentInput[] = []): { turnId: string; messageId: string } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread introuvable");
    if (this.running.has(threadId)) throw new RpcError("conflict", "Un tour est déjà en cours sur ce thread");
    if (!text.trim() && !attachments.length) throw new RpcError("bad_request", "Message vide");
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new RpcError("not_found", "Projet introuvable");
    const adapter = this.providers.get(thread.providerId);
    if (!adapter) throw new RpcError("bad_request", `Provider inconnu : ${thread.providerId}`);
    const cwd = thread.cwd || project.path;
    if (!existsSync(cwd)) throw new RpcError("bad_request", `Dossier de travail introuvable : ${cwd}`);
    if (thread.archivedAt) throw new RpcError("conflict", "Ce thread est clôturé");

    const turnId = newId("turn");
    const stored = this.saveAttachments(threadId, attachments);
    const userParts: MessagePart[] = [
      ...(text.trim() ? [{ kind: "text" as const, text }] : []),
      ...stored.map((a): MessagePart => ({ kind: "attachment", name: a.name, mime: a.mime, size: a.size, path: a.path })),
    ];
    const userMessage = this.store.insertMessage({ threadId, turnId, role: "user", parts: userParts, state: "complete" });
    this.bus.publish({ type: "message.created", message: userMessage });

    const isFirst = thread.title === "Nouveau thread";
    let current = this.store.updateThread(threadId, {
      status: "running",
      ...(isFirst ? { title: titleFrom(text || stored[0]?.name || "") } : {}),
    });
    this.publishThread(current);

    const assistant = this.store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: "streaming" });
    this.bus.publish({ type: "message.created", message: assistant });
    this.bus.publish({ type: "turn.started", threadId, turnId, at: Date.now() });
    this.store.appendEvent(threadId, turnId, "turn.started", { providerId: thread.providerId, model: thread.model, mode: thread.mode });

    const ctrl = new AbortController();
    const assembler = new MessageAssembler(assistant, (e) => this.bus.publish(e));
    let finishTurn!: () => void;
    const turn: ActiveTurn = {
      turnId,
      ctrl,
      assembler,
      pending: new Map(),
      approvals: new Map(),
      steered: false,
      done: new Promise((r) => (finishTurn = r)),
    };
    let drainAfter = false;
    this.running.set(threadId, turn);

    let usage: TurnUsage | undefined;
    let lastSave = 0;
    const save = (force = false) => {
      const now = Date.now();
      if (force || now - lastSave > 500) {
        lastSave = now;
        this.store.saveMessage(assembler.message);
      }
    };
    const toolCategories = new Map<string, string | undefined>();

    const onEvent = (e: ProviderEvent) => {
      switch (e.type) {
        case "session":
          if (e.sessionId !== current.providerSessionId) {
            current = this.store.updateThread(threadId, { providerSessionId: e.sessionId });
          }
          return;
        case "usage":
          usage = { ...usage, ...stripUndefined(e.usage) };
          return;
        case "raw":
          this.bus.publish({ type: "terminal.output", threadId, turnId, data: e.data });
          return;
        case "error":
          return;
        case "tool.start":
          // Chemins affichés relativement au dossier du thread.
          e = { ...e, title: relativeTitle(e.title, cwd) };
          toolCategories.set(e.toolId, e.category);
          this.store.appendEvent(threadId, turnId, e.type, e);
          break;
        case "tool.end":
          this.store.appendEvent(threadId, turnId, e.type, e);
          if (TOUCHES_GIT.has(toolCategories.get(e.toolId) ?? "")) this.bus.publish({ type: "git.changed", threadId });
          break;
      }
      assembler.apply(e);
      save(e.type === "tool.start" || e.type === "tool.end");
    };

    const scratchDir = mkdtempSync(join(tmpdir(), "yume-turn-"));
    const mcpServers = this.store.listMcpServers().filter((s) => s.enabled);
    const started = Date.now();
    void Promise.resolve()
      .then(() =>
        adapter.runTurn({
          threadId,
          turnId,
          cwd,
          prompt: text,
          model: thread.model,
          mode: thread.mode,
          sessionId: thread.providerSessionId,
          // Chaque provider décide de ce qu'il sait injecter (ACP détecté à la volée, CLI sans MCP…).
          mcpServers,
          attachments: stored,
          yumeMcp: this.opts.yumeMcp?.(threadId) ?? null,
          scratchDir,
          requestApproval: (req) => this.requestApproval(threadId, req),
          signal: ctrl.signal,
          emit: onEvent,
        }),
      )
      .then(
        () => {
          const interrupted = ctrl.signal.aborted;
          // File d'attente : on enchaîne après un tour terminé, ou après un tour interrompu pour un message « steer ».
          drainAfter = !interrupted || turn.steered;
          if (interrupted) assembler.apply({ type: "text", text: turn.steered ? "_Redirigé par un nouveau message._" : "_Interrompu._" });
          assembler.finish("complete");
          this.store.saveMessage(assembler.message);
          const final = { ...usage, durationMs: usage?.durationMs ?? Date.now() - started };
          this.bus.publish({ type: "turn.completed", threadId, turnId, usage: final, at: Date.now() });
          this.store.appendEvent(threadId, turnId, interrupted ? "turn.interrupted" : "turn.completed", { usage: final });
          this.publishThread(this.store.updateThread(threadId, { status: "idle" }));
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          drainAfter = turn.steered;
          assembler.finish("error");
          this.store.saveMessage(assembler.message);
          this.bus.publish({ type: "turn.failed", threadId, turnId, error: message, at: Date.now() });
          this.store.appendEvent(threadId, turnId, "turn.failed", { error: message });
          this.publishThread(this.store.updateThread(threadId, { status: "error" }));
        },
      )
      .finally(() => {
        for (const resolve of turn.pending.values()) resolve("deny");
        this.running.delete(threadId);
        rmSync(scratchDir, { recursive: true, force: true });
        this.bus.publish({ type: "git.changed", threadId });
        finishTurn();
        if (drainAfter && this.queues.get(threadId)?.length) {
          this.draining.add(threadId);
          setImmediate(() => this.drain(threadId));
        }
      });

    return { turnId, messageId: assistant.id };
  }

  private saveAttachments(threadId: string, inputs: AttachmentInput[]): StoredAttachment[] {
    if (!inputs.length) return [];
    const dir = join(this.opts.dataDir, "attachments", threadId);
    mkdirSync(dir, { recursive: true });
    return inputs.map((a) => {
      const data = Buffer.from(a.dataBase64, "base64");
      const safe = basename(a.name).replace(/[^\w.\- ]+/g, "_").slice(-120) || "fichier";
      const path = join(dir, `${newId("att").slice(-8)}-${safe}`);
      writeFileSync(path, data);
      return { name: a.name, mime: a.mime || "application/octet-stream", size: data.length, path, isImage: a.mime.startsWith("image/") };
    });
  }

  private publishThread(thread: Thread) {
    this.bus.publish({ type: "thread.updated", thread });
  }
}

/** Construit le message assistant partie par partie et émet les ThreadEvents correspondants. */
export class MessageAssembler {
  readonly message: Message;
  private readonly toolIndex = new Map<string, number>();

  constructor(
    message: Message,
    private readonly publish: (e: DaemonEvent) => void,
  ) {
    this.message = { ...message, parts: [...message.parts] };
  }

  apply(e: ProviderEvent) {
    const parts = this.message.parts;
    const base = { threadId: this.message.threadId, messageId: this.message.id };
    switch (e.type) {
      case "text.delta":
      case "reasoning.delta": {
        const kind = e.type === "text.delta" ? "text" : "reasoning";
        let index = parts.length - 1;
        const last = parts[index];
        if (!last || last.kind !== kind) {
          parts.push({ kind, text: "" });
          index = parts.length - 1;
        }
        (parts[index] as { text: string }).text += e.text;
        this.publish({ type: "message.delta", ...base, partIndex: index, kind, text: e.text });
        return;
      }
      case "text": {
        const last = parts[parts.length - 1];
        const part: MessagePart = { kind: "text", text: last?.kind === "text" && last.text ? `\n\n${e.text}` : e.text };
        if (last?.kind === "text") {
          last.text += part.text;
          this.publish({ type: "message.part", ...base, partIndex: parts.length - 1, part: last });
        } else {
          parts.push(part);
          this.publish({ type: "message.part", ...base, partIndex: parts.length - 1, part });
        }
        return;
      }
      case "tool.start": {
        const part: MessagePart = {
          kind: "tool",
          toolId: e.toolId,
          name: e.name,
          title: e.title,
          input: e.input,
          status: "running",
          ...(e.category ? { category: e.category } : {}),
          ...(e.diff ? { diff: e.diff } : {}),
        };
        // Même outil annoncé de nouveau (titre ou diff précisés en cours de route) : mise à jour sur place.
        const known = this.toolIndex.get(e.toolId);
        const prev = known === undefined ? undefined : parts[known];
        if (known !== undefined && prev?.kind === "tool") {
          const updated: MessagePart = { ...prev, ...part, status: prev.status, output: prev.output, diff: part.diff ?? prev.diff };
          parts[known] = updated;
          this.publish({ type: "message.part", ...base, partIndex: known, part: updated });
          return;
        }
        parts.push(part);
        this.toolIndex.set(e.toolId, parts.length - 1);
        this.publish({ type: "message.part", ...base, partIndex: parts.length - 1, part });
        return;
      }
      case "tool.end": {
        const index = this.toolIndex.get(e.toolId);
        const prev = index === undefined ? undefined : parts[index];
        if (index === undefined || !prev || prev.kind !== "tool") return;
        const part: MessagePart = { ...prev, output: e.output, status: e.isError ? "error" : "done", ...(e.diff ? { diff: e.diff } : {}) };
        parts[index] = part;
        this.publish({ type: "message.part", ...base, partIndex: index, part });
        return;
      }
    }
  }

  /** Ajoute (ou remplace) une carte d'approbation dans le message. */
  upsertApproval(part: Extract<MessagePart, { kind: "approval" }>) {
    const parts = this.message.parts;
    let index = parts.findIndex((p) => p.kind === "approval" && p.requestId === part.requestId);
    if (index === -1) {
      parts.push(part);
      index = parts.length - 1;
    } else parts[index] = part;
    this.publish({ type: "message.part", threadId: this.message.threadId, messageId: this.message.id, partIndex: index, part });
  }

  setApprovalStatus(requestId: string, status: Extract<MessagePart, { kind: "approval" }>["status"]) {
    const prev = this.message.parts.find((p) => p.kind === "approval" && p.requestId === requestId);
    if (prev?.kind === "approval") this.upsertApproval({ ...prev, status });
  }

  finish(state: Message["state"]) {
    // Un outil encore « running » à la fin du tour est considéré comme terminé.
    this.message.parts.forEach((p, i) => {
      if (p.kind === "tool" && p.status === "running") {
        const part: MessagePart = { ...p, status: state === "error" ? "error" : "done" };
        this.message.parts[i] = part;
        this.publish({ type: "message.part", threadId: this.message.threadId, messageId: this.message.id, partIndex: i, part });
      }
    });
    this.message.state = state;
    this.publish({ type: "message.completed", threadId: this.message.threadId, messageId: this.message.id, state });
  }
}

function relativeTitle(title: string, cwd: string) {
  const root = cwd.replace(/[\\/]+$/, "");
  return root ? title.split(root + "/").join("").split(root + "\\").join("") : title;
}

function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? line.slice(0, 59).trimEnd() + "…" : line || "Nouveau thread";
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
