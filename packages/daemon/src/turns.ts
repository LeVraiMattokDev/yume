import { EventEmitter } from "node:events";
import type { DaemonEvent, Message, MessagePart, Thread, TurnUsage } from "@yume/protocol";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { ProviderEvent } from "./providers/types.ts";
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

/**
 * Orchestration d'un tour : message utilisateur → provider → message assistant streamé.
 * Traduit les ProviderEvents en messages persistés et en ThreadEvents normalisés.
 */
export class TurnRunner {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly store: Store,
    private readonly providers: ProviderRegistry,
    private readonly bus: EventBus,
  ) {}

  isRunning(threadId: string) {
    return this.running.has(threadId);
  }

  interrupt(threadId: string): boolean {
    const ctrl = this.running.get(threadId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }

  interruptAll() {
    for (const ctrl of this.running.values()) ctrl.abort();
  }

  send(threadId: string, text: string): { turnId: string; messageId: string } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread introuvable");
    if (this.running.has(threadId)) throw new RpcError("conflict", "Un tour est déjà en cours sur ce thread");
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new RpcError("not_found", "Projet introuvable");
    const adapter = this.providers.get(thread.providerId);
    if (!adapter) throw new RpcError("bad_request", `Provider inconnu : ${thread.providerId}`);

    const turnId = newId("turn");
    const userMessage = this.store.insertMessage({
      threadId,
      turnId,
      role: "user",
      parts: [{ kind: "text", text }],
      state: "complete",
    });
    this.bus.publish({ type: "message.created", message: userMessage });

    const isFirst = thread.title === "Nouveau thread";
    let current = this.store.updateThread(threadId, {
      status: "running",
      ...(isFirst ? { title: titleFrom(text) } : {}),
    });
    this.publishThread(current);

    const assistant = this.store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: "streaming" });
    this.bus.publish({ type: "message.created", message: assistant });
    this.bus.publish({ type: "turn.started", threadId, turnId, at: Date.now() });
    this.store.appendEvent(threadId, turnId, "turn.started", { providerId: thread.providerId, model: thread.model });

    const ctrl = new AbortController();
    this.running.set(threadId, ctrl);

    const assembler = new MessageAssembler(assistant, (e) => this.bus.publish(e));
    let usage: TurnUsage | undefined;
    let lastSave = 0;
    const save = (force = false) => {
      const now = Date.now();
      if (force || now - lastSave > 500) {
        lastSave = now;
        this.store.saveMessage(assembler.message);
      }
    };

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
        case "tool.end":
          this.store.appendEvent(threadId, turnId, e.type, e);
          break;
      }
      assembler.apply(e);
      save(e.type === "tool.start" || e.type === "tool.end");
    };

    const started = Date.now();
    void adapter
      .runTurn({
        threadId,
        turnId,
        cwd: project.path,
        prompt: text,
        model: thread.model,
        sessionId: thread.providerSessionId,
        signal: ctrl.signal,
        emit: onEvent,
      })
      .then(
        () => {
          const interrupted = ctrl.signal.aborted;
          if (interrupted) assembler.apply({ type: "text", text: "_Interrompu._" });
          assembler.finish("complete");
          this.store.saveMessage(assembler.message);
          const final = { ...usage, durationMs: usage?.durationMs ?? Date.now() - started };
          this.bus.publish({ type: "turn.completed", threadId, turnId, usage: final, at: Date.now() });
          this.store.appendEvent(threadId, turnId, interrupted ? "turn.interrupted" : "turn.completed", { usage: final });
          this.publishThread(this.store.updateThread(threadId, { status: "idle" }));
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          assembler.finish("error");
          this.store.saveMessage(assembler.message);
          this.bus.publish({ type: "turn.failed", threadId, turnId, error: message, at: Date.now() });
          this.store.appendEvent(threadId, turnId, "turn.failed", { error: message });
          this.publishThread(this.store.updateThread(threadId, { status: "error" }));
        },
      )
      .finally(() => this.running.delete(threadId));

    return { turnId, messageId: assistant.id };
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
        const part: MessagePart = { kind: "tool", toolId: e.toolId, name: e.name, title: e.title, input: e.input, status: "running" };
        parts.push(part);
        this.toolIndex.set(e.toolId, parts.length - 1);
        this.publish({ type: "message.part", ...base, partIndex: parts.length - 1, part });
        return;
      }
      case "tool.end": {
        const index = this.toolIndex.get(e.toolId);
        const prev = index === undefined ? undefined : parts[index];
        if (index === undefined || !prev || prev.kind !== "tool") return;
        const part: MessagePart = { ...prev, output: e.output, status: e.isError ? "error" : "done" };
        parts[index] = part;
        this.publish({ type: "message.part", ...base, partIndex: index, part });
        return;
      }
    }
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

function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? line.slice(0, 59).trimEnd() + "…" : line || "Nouveau thread";
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
