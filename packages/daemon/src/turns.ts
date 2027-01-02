import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { collectFileReferences } from "./file-references.ts";
import { storeToolImages } from "./tool-images.ts";
import { readImages } from "./providers/images.ts";
import { writeLine } from "./writing.ts";
import { agentNote } from "./agent-note.ts";
import { BACKGROUND_COMPACT_AT, DEFAULT_MODEL_RULES, contextLimit, effectiveEffort, titleFrom } from "@yume/protocol";
import type {
  AgentSession,
  CompactOutcome,
  ContextUsage,
  DaemonEvent,
  DesignKind,
  Message,
  MessagePart,
  ModelOption,
  PendingApproval,
  Project,
  ProviderQuota,
  QueuedMessage,
  ReturnedFile,
  SendDelivery,
  SendResult,
  Settings,
  Thread,
  ThreadUsage,
  ToolCategory,
  TurnUsage,
} from "@yume/protocol";
import { waitDurations } from "./reply-time.ts";
import { attachmentPath, checkAttachment, readAttachment } from "./attachments.ts";
import { estimateCost } from "./pricing.ts";
import { RpcError } from "./errors.ts";
import { ProjectGate } from "./project-gate.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import { checkpointRef, takeCheckpoint } from "./checkpoints.ts";
import { markWorktree } from "./git.ts";
import { buildHandoff } from "./handoff.ts";
import { describeArtifactCall } from "./mcp/artifact-tools.ts";
import { describeReading } from "./mcp/describe.ts";
import { agentServers } from "./mcp/names.ts";
import { truncate } from "./providers/cli-provider.ts";
import { prettyModelId } from "./providers/models.ts";
import { turnShare } from "./providers/tokens.ts";
import type { ApprovalDecision, ApprovalRequest, ProviderAdapter, ProviderEvent, SharedContext, StoredAttachment, YumeMcpAccess } from "./providers/types.ts";
import { ReplySaver } from "./reply-saver.ts";
import { ShellRuns } from "./shell-runs.ts";
import { newId, type Store } from "./store.ts";
import type { SendReceipt } from "./send-receipts.ts";
import { copyIgnored, LostWorktree, runCommand, worktreeTop } from "./worktree-setup.ts";

/** Internal event bus: the WebSocket server subscribes to it to broadcast to clients. */
export class EventBus extends EventEmitter<{ event: [DaemonEvent] }> {
  publish(event: DaemonEvent) {
    // One observer must not stop another or leave an accepted turn without its agent.
    // rawListeners keeps the wrappers that unsubscribe one-time listeners.
    for (const listener of this.rawListeners("event")) {
      try {
        const result: unknown = listener.call(this, event);
        if (result instanceof Promise) void result.catch((err: unknown) => console.error(`[events] ${event.type}`, err));
      } catch (err) {
        console.error(`[events] ${event.type}`, err);
      }
    }
  }
}

export { RpcError };

export interface AttachmentInput {
  name: string;
  mime: string;
  dataBase64: string;
}

export interface TurnRunnerOptions {
  /** Learns model names and subscription limits reported by the CLIs during turns. */
  learn?: {
    resolution: (providerId: string, alias: string, full: string) => void;
    models: (providerId: string, models: ModelOption[]) => void;
    efforts: (providerId: string, model: string, efforts: string[]) => void;
    quota: (providerId: string, quota: ProviderQuota) => void;
  };
  /** Daemon data folder (attachments under `attachments/<thread>/`). */
  dataDir: string;
  /** Access to Yume's MCP server for a given thread (null if disabled). */
  yumeMcp?: (threadId: string) => YumeMcpAccess | null;
  /** Settings > Use all agents, and the model rules. Absent: agents get no note about the other providers. */
  providerSettings?: () => Pick<Settings, "crossProvider" | "modelRules">;
  /** Settings > Share context when switching agent (default: on). */
  shareContext?: () => boolean;
  /** Settings > Compact in the background (default: off here, on in the settings). */
  replySuggestions?: () => boolean;
  autoCompact?: () => boolean;
}

/** What a Baku adds to the turns of its thread; set once the service exists. */
export interface BakuHooks {
  /** What its agent must know about itself. */
  brief: (thread: Thread) => string | null;
  describeTool: (thread: Thread, name: string, args: Record<string, unknown>) => { title: string; category: ToolCategory } | null;
}

/** Who a message comes from, when the user did not write it. */
export type MessageOrigin = Pick<Extract<MessagePart, { kind: "origin" }>, "by" | "name">;

/** What goes with a message besides its text and its files. */
export interface MessageExtras {
  origin?: MessageOrigin;
  design?: DesignKind;
  /** The interface that sent it. */
  answerTo?: string;
}

interface ActiveTurn {
  turnId: string;
  /** Who asked for it, when it was not the user. */
  origin?: MessageOrigin;
  ctrl: AbortController;
  /** Null while the agent compacts its session: nothing is written in the thread. */
  assembler: MessageAssembler | null;
  /** Context tokens when the compaction in progress started. */
  sizeBefore?: number;
  pending: Map<string, (status: "allowed" | "denied" | "expired") => void>;
  approvals: Map<string, PendingApproval>;
  shellRuns?: ShellRuns;
  /** Turn ended by Yume to move on to a "steer" message. */
  steered: boolean;
  /** Queue entries already paused before a compaction. Only a new turn or Send now resumes them. */
  held?: Set<string>;
  done: Promise<void>;
}

interface QueueEntry extends QueuedMessage {
  stored: StoredAttachment[];
  origin?: MessageOrigin;
  position: number;
}

/** Tells one version of a note or a brief from another, in the thread's session. */
const markOf = (text: string) => createHash("sha256").update(text).digest("base64url").slice(0, 16);

const describeFile = ({ name, mime, size }: StoredAttachment) => ({ name, mime, size });

/**
 * Messages a resumed session has not seen. No entry: a session from before Yume tracked this,
 * taken as up to date. A seen message that no longer exists: everything, to be safe.
 */
function missedSince(earlier: Message[], session: AgentSession | undefined): Message[] {
  if (!session) return [];
  if (!session.seenMessageId) return earlier;
  const i = earlier.findIndex((m) => m.id === session.seenMessageId);
  return i < 0 ? earlier : earlier.slice(i + 1);
}

type CompactionEvent = Extract<ProviderEvent, { type: "compaction" }>;

/** Tool categories that can change the working tree: notify the Git panel. */
const TOUCHES_GIT = new Set(["edit", "command"]);

/** Written at the end of an answer the user cut short. */
export const INTERRUPTED = "_Interrupted._";
export const STEERED = "_Steered to a new message._";

/**
 * Turn orchestration: user message → provider → streamed assistant message.
 * Translates ProviderEvents into persisted messages and normalized ThreadEvents.
 * Also handles attachments, MCP injection, approvals and the turn's temporary folder.
 */
export class TurnRunner {
  private readonly running = new Map<string, ActiveTurn>();
  /** Saved as they change (`queued_messages`). After a restart they wait for the next turn, or for "Send now". */
  private readonly queues = new Map<string, QueueEntry[]>();
  /** Deferred work belongs to the reply that scheduled it, until a newer turn starts. */
  private readonly followUps = new Map<string, { kind: "queue" | "compact"; timer: NodeJS.Immediate; held?: Set<string> }>();
  private stopping = false;
  /** Thread operations that must finish before another turn can start. */
  private readonly paused = new Map<string, "close" | "rewind">();
  /** Threads where a background compaction did not help: only the user asks again. */
  private readonly keepAsIs = new Set<string>();
  /** Providers whose agent did not take Yume's MCP server at its last turn: they are shown no note. */
  private readonly withoutTools = new Set<string>();
  baku: BakuHooks | null = null;
  /** No new turn on a project being removed; the thread service shares it for creations and removals. */
  readonly gate = new ProjectGate();

  manualTitle(threadId: string) {
    this.store.setSetting(titleKey(threadId), true);
  }

  constructor(
    private readonly store: Store,
    private readonly providers: ProviderRegistry,
    private readonly bus: EventBus,
    private readonly opts: TurnRunnerOptions,
  ) {
    for (const { files, extras, ...message } of store.listQueued()) {
      const stored = this.storedFiles(message, files);
      const entry = { ...message, ...extras, attachments: stored.map(describeFile), stored };
      this.queues.set(entry.threadId, [...(this.queues.get(entry.threadId) ?? []), entry]);
    }
    bus.on("event", (e) => {
      if (e.type === "thread.deleted") {
        store.deleteSetting(allowKey(e.threadId));
        store.deleteSetting(titleKey(e.threadId));
        this.keepAsIs.delete(e.threadId);
        this.forgetQueue(e.threadId);
      }
    });
  }

  /** The agent holds the thread's session: a turn, or a compaction. */
  isRunning(threadId: string) {
    return this.running.has(threadId);
  }

  /** Archiving or deleting the thread has started, even if its agent is still stopping. */
  isClosing(threadId: string) {
    return this.paused.get(threadId) === "close";
  }

  /** The turn in progress. `origin`: who asked for it, when it was not the user. */
  current(threadId: string): Pick<ActiveTurn, "turnId" | "origin"> | undefined {
    return this.running.get(threadId);
  }

  /** Whether this very turn goes on: neither over, nor being stopped, nor replaced by another. */
  goesOn(threadId: string, turnId: string | undefined) {
    const turn = this.running.get(threadId);
    return turn !== undefined && turn.turnId === turnId && !turn.ctrl.signal.aborted;
  }

  /** Between turns the next send still owns the thread, unless its message was taken back. */
  private isDraining(threadId: string) {
    const pending = this.followUps.get(threadId);
    return pending?.kind === "queue" && !!this.nextQueued(threadId, pending.held);
  }

  private nextQueued(threadId: string, held?: Set<string>) {
    const queue = this.queues.get(threadId);
    return held?.size ? queue?.find((m) => !held.has(m.id)) : queue?.[0];
  }

  /** Turn in progress, or a queued message about to be sent. A compaction alone does not count: the reply is there. */
  isBusy(threadId: string) {
    const turn = this.running.get(threadId);
    return turn ? Boolean(turn.assembler || this.nextQueued(threadId, turn.held)) : this.isDraining(threadId);
  }

  interrupt(threadId: string): boolean {
    const turn = this.running.get(threadId);
    if (!turn) {
      // The end of its last turn could not be saved (full disk): the thread is still marked as running.
      const status = this.store.getThread(threadId)?.status;
      if (status === "running" || status === "compacting") this.publishThread(this.store.updateThread(threadId, { status: "idle" }));
      return false;
    }
    // Stop can arrive while the agent is still finishing an earlier Steer.
    if (!turn.assembler && turn.steered) turn.held = new Set(this.queues.get(threadId)?.map((m) => m.id));
    turn.steered = false;
    turn.ctrl.abort();
    return true;
  }

  /** The daemon stops, maybe before the agents do: what they wrote so far is saved first. */
  interruptAll() {
    this.stopping = true;
    for (const { timer } of this.followUps.values()) clearImmediate(timer);
    this.followUps.clear();
    for (const [threadId, turn] of this.running) {
      const { assembler } = turn;
      if (assembler) attempt(threadId, () => this.store.saveMessage(assembler.message));
      turn.ctrl.abort();
    }
  }

  /** Waits for the thread's current turn to end (resolves immediately if there is none). */
  waitForIdle(threadId: string): Promise<void> {
    return this.running.get(threadId)?.done ?? Promise.resolve();
  }

  /** Stops the thread's turn and closes what its agent keeps open: nothing of it uses the folder any more. */
  async halt(threadId: string): Promise<void> {
    this.interrupt(threadId);
    await this.waitForIdle(threadId);
    await this.providers.release(threadId);
  }

  /**
   * Closing a thread stops its turn. A rewind needs an idle thread, and a queued turn about
   * to start counts as busy. Both keep new turns out while changing the files and session.
   */
  async pauseFor<T>(threadId: string, action: "close" | "rewind", work: () => Promise<T>): Promise<T> {
    if (action === "rewind" && (this.running.has(threadId) || this.isDraining(threadId))) {
      throw new RpcError("conflict", "Stop the turn before rewinding");
    }
    this.paused.set(threadId, action);
    try {
      if (action === "close") await this.halt(threadId);
      return await work();
    } finally {
      this.paused.delete(threadId);
    }
  }

  /** The thread's messages, with the reply being written as it is now: the database lags behind the stream. */
  messages(threadId: string): Message[] {
    const saved = this.store.listMessages(threadId);
    const live = this.running.get(threadId)?.assembler?.message;
    const waits = waitDurations(this.store.replyWaits(threadId));
    const starts = new Map<string, number>();
    const replies = new Map(saved.filter((m) => m.role === "assistant" && m.turnId).map((m) => [m.turnId, m]));
    for (const event of this.store.listEventsByTypes(threadId, ["turn.started", "turn.completed", "turn.interrupted"])) {
      if (!event.turnId) continue;
      const reply = replies.get(event.turnId);
      if (!reply) continue;
      const payload = event.payload as { providerId?: string; usage?: TurnUsage; wallMs?: number } | null;
      if (event.type === "turn.started") {
        starts.set(event.turnId, event.createdAt);
        if (payload?.providerId) reply.providerId = payload.providerId;
      } else {
        const wallMs = payload?.wallMs;
        const elapsed = event.createdAt - (starts.get(event.turnId) ?? reply.createdAt);
        const stats = turnStats(payload?.usage, waits.get(event.turnId), wallMs && wallMs > 0 ? wallMs : elapsed);
        if (stats) reply.turnStats = stats;
      }
    }
    return live ? saved.map((m) => (m.id === live.id ? live : m)) : saved;
  }

  hasFileReference(threadId: string, path: string): boolean {
    const live = this.running.get(threadId)?.assembler;
    const saved = this.store.fileReferences(threadId, live?.message.id);
    return saved.paths.has(path) || (saved.hasLive && !!live?.hasFile(path));
  }

  /** The thread's latest assistant message, preferring the live streaming reply if any. */
  lastAssistantMessage(threadId: string): Message | undefined {
    const live = this.running.get(threadId)?.assembler?.message;
    if (live?.role === "assistant") return live;
    return this.store.lastAssistantMessage(threadId);
  }

  /**
   * Approval request for a thread's current turn: adds a card to the assistant message
   * and waits for the user's answer (`respondApproval`). Denied automatically if the turn stops, or already has.
   */
  requestApproval(threadId: string, req: ApprovalRequest, asker?: AbortSignal): Promise<ApprovalDecision> {
    const turn = this.running.get(threadId);
    const assembler = turn?.assembler;
    if (!turn || !assembler || turn.ctrl.signal.aborted || asker?.aborted) {
      if (req.toolId) turn?.shellRuns?.drop(req.toolId);
      return Promise.resolve("deny");
    }
    // "Allow for this thread" was chosen earlier for this tool: no card, the agent goes on.
    if (this.allowedTools(threadId).includes(req.toolName)) {
      this.store.appendEvent(threadId, turn.turnId, "approval.auto", { ...req });
      return Promise.resolve("allow");
    }
    const requestId = newId("apr");
    const cwd = this.store.getThread(threadId)?.cwd ?? "";
    const title = relativeTitle(req.title, cwd);
    assembler.upsertApproval({ kind: "approval", requestId, toolName: req.toolName, toolId: req.toolId, title, input: req.input, status: "pending" });
    this.store.saveMessage(assembler.message);
    this.store.appendEvent(threadId, turn.turnId, "approval.requested", { requestId, ...req });
    turn.approvals.set(requestId, { threadId, turnId: turn.turnId, requestId, toolName: req.toolName, title, input: req.input, createdAt: Date.now() });
    this.publishApprovals(threadId);
    let timer: NodeJS.Timeout | undefined;
    return new Promise<ApprovalDecision>((resolve) => {
      const settle = (status: "allowed" | "denied" | "expired") => {
        if (!turn.pending.delete(requestId)) return;
        turn.approvals.delete(requestId);
        if (status !== "allowed" && req.toolId) turn.shellRuns?.drop(req.toolId);
        clearTimeout(timer);
        turn.ctrl.signal.removeEventListener("abort", onAbort);
        asker?.removeEventListener("abort", onAbort);
        assembler.setApprovalStatus(requestId, status);
        this.publishApprovals(threadId);
        attempt(threadId, () => {
          this.store.saveMessage(assembler.message);
          this.store.appendEvent(threadId, turn.turnId, "approval.resolved", { requestId, status });
        });
        resolve(status === "allowed" ? "allow" : "deny");
      };
      const onAbort = () => settle("expired");
      turn.pending.set(requestId, settle);
      turn.ctrl.signal.addEventListener("abort", onAbort, { once: true });
      asker?.addEventListener("abort", onAbort, { once: true });
      if (req.expiresInMs) timer = setTimeout(onAbort, req.expiresInMs);
    });
  }

  /** Card of an artifact in the reply being written: one per artifact, showing its last version. */
  showArtifact(threadId: string, part: Extract<MessagePart, { kind: "artifact" }>) {
    const assembler = this.running.get(threadId)?.assembler;
    if (!assembler) return;
    assembler.put(part, (p) => p.kind === "artifact" && p.artifactId === part.artifactId);
    this.store.saveMessage(assembler.message);
  }

  private publishApprovals(threadId: string) {
    this.bus.publish({ type: "thread.approvals", threadId, approvals: this.listApprovals(threadId) });
  }

  /** Pending approval requests, for one thread or for all. */
  listApprovals(threadId?: string): PendingApproval[] {
    const turns = threadId ? [this.running.get(threadId)].filter((t): t is ActiveTurn => !!t) : [...this.running.values()];
    return turns.flatMap((t) => [...t.approvals.values()]).sort((a, b) => a.createdAt - b.createdAt);
  }

  /**
   * Sends a message whether or not the thread is busy. Idle: the turn starts.
   * Busy: "auto"/"queue" enqueue it, "steer" interrupts the turn and restarts with this message, "now" refuses.
   * During a compaction, "now" waits too: the thread looks idle to whoever sends.
   */
  submit(threadId: string, text: string, attachments: AttachmentInput[] = [], delivery: SendDelivery = "now", extras: MessageExtras = {}, receipt?: SendReceipt): SendResult {
    this.assertAccepting();
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
    this.gate.assertOpen(thread.projectId);
    const turn = this.running.get(threadId);
    if (!turn && !this.isDraining(threadId)) return { status: "started", ...this.send(threadId, text, attachments, { ...extras, receipt }) };
    if (delivery === "now" && (!turn || turn.assembler)) throw new RpcError("conflict", "A turn is already running on this thread");
    this.assertTakesTurns(thread);
    if (!text.trim() && !attachments.length) throw new RpcError("bad_request", "Empty message");
    const queue = this.queues.get(threadId) ?? [];
    // Sent after Stop, it only waits for the agent to have stopped.
    const steer = delivery === "steer" || (delivery === "auto" && turn?.ctrl.signal.aborted && !turn.steered);
    // The first request during compaction goes ahead of a paused queue, just as on an idle thread.
    const next = steer || (!!turn?.held?.size && !this.nextQueued(threadId, turn.held));
    const message = {
      id: newId("que"),
      threadId,
      turnId: newId("turn"),
      position: next ? before(queue) : (queue.at(-1)?.position ?? 0) + 1,
      text,
      createdAt: Date.now(),
    };
    const result: SendResult = { status: "queued", queueId: message.id, turnId: message.turnId, position: next ? 1 : queue.length + 1 };
    const stored = this.saveWithAttachments(threadId, attachments, (files) => {
      this.store.addQueued({ ...message, files, extras });
      if (receipt) this.store.saveReceipt({ threadId, ...receipt, result });
      return files;
    });
    const entry: QueueEntry = { ...message, ...extras, attachments: stored.map(describeFile), stored };
    if (next) queue.unshift(entry);
    else queue.push(entry);
    this.queues.set(threadId, queue);
    this.publishQueue(threadId);
    if (steer && turn) {
      turn.steered = true;
      turn.ctrl.abort();
    }
    return result;
  }

  queue(threadId: string): QueuedMessage[] {
    return (this.queues.get(threadId) ?? []).map(({ stored: _stored, origin: _origin, position: _position, ...m }) => m);
  }

  /** The files of a message that waits, as they were sent. */
  queuedFiles(threadId: string, queueId: string): ReturnedFile[] {
    const entry = this.queues.get(threadId)?.find((m) => m.id === queueId);
    return entry?.stored.map(readAttachment) ?? [];
  }

  dequeue(threadId: string, queueId: string): boolean {
    const entry = this.queues.get(threadId)?.find((m) => m.id === queueId);
    if (!entry) return false;
    this.store.removeQueued(queueId);
    this.leaveQueue(threadId, queueId);
    dropFiles(entry.stored);
    return true;
  }

  private leaveQueue(threadId: string, queueId: string) {
    const left = (this.queues.get(threadId) ?? []).filter((m) => m.id !== queueId);
    if (left.length) this.queues.set(threadId, left);
    else this.queues.delete(threadId);
    this.publishQueue(threadId);
  }

  /**
   * "Send now" for a queued message: it moves to the front and steers the current turn
   * (or goes out immediately if the thread is idle). Attachments are kept.
   */
  promote(threadId: string, queueId: string): boolean {
    const thread = this.store.getThread(threadId);
    const queue = this.queues.get(threadId);
    const index = queue?.findIndex((m) => m.id === queueId) ?? -1;
    if (!thread || !queue || index < 0) return false;
    this.assertTakesTurns(thread);
    const entry = queue[index]!;
    const turn = this.running.get(threadId);
    if (!turn && !this.isDraining(threadId)) {
      this.sendQueued(threadId, entry);
      return true;
    }
    // Do not interrupt a working agent to send a message that cannot start.
    entry.stored.forEach(checkAttachment);
    const position = before(queue);
    // Saved first: when that fails, nothing has moved.
    this.store.moveQueued(queueId, position);
    entry.position = position;
    queue.splice(index, 1);
    queue.unshift(entry);
    (turn ?? this.followUps.get(threadId))?.held?.delete(queueId);
    this.publishQueue(threadId);
    if (turn) {
      turn.steered = true;
      turn.ctrl.abort();
    }
    return true;
  }

  private assertAccepting() {
    if (this.stopping) throw new RpcError("conflict", "The daemon is stopping");
  }

  private assertTakesTurns({ id, archivedAt }: Thread) {
    this.assertAccepting();
    if (this.paused.get(id) === "rewind") throw new RpcError("conflict", "This thread is being rewound");
    if (this.paused.has(id)) throw new RpcError("conflict", "This thread is being closed");
    if (archivedAt) throw new RpcError("conflict", "This thread is archived");
  }

  clearQueue(threadId: string) {
    if (!this.queues.has(threadId)) return;
    this.store.clearQueued(threadId);
    this.forgetQueue(threadId);
  }

  /** After the queue rows are gone, including by cascade when deleting a thread or project. */
  forgetQueue(threadId: string) {
    const queue = this.queues.get(threadId);
    if (!queue) return;
    this.queues.delete(threadId);
    dropFiles(queue.flatMap((m) => m.stored));
    this.publishQueue(threadId);
  }

  /** Only this turn's outcome may decide whether the queue goes on. */
  private begin(threadId: string, turn: ActiveTurn) {
    const pending = this.followUps.get(threadId);
    if (pending) {
      clearImmediate(pending.timer);
      this.followUps.delete(threadId);
    }
    this.running.set(threadId, turn);
  }

  /** Its files stay where they are: they are those of the message in the thread now. */
  private sendQueued(threadId: string, entry: QueueEntry) {
    entry.stored.forEach(checkAttachment);
    this.send(threadId, entry.text, [], { ...entry, queueId: entry.id });
    this.leaveQueue(threadId, entry.id);
  }

  private schedule(threadId: string, kind: "queue" | "compact", held?: Set<string>) {
    if (this.stopping) return;
    const timer = setImmediate(() => {
      this.followUps.delete(threadId);
      if (this.running.has(threadId) || this.paused.has(threadId)) return;
      try {
        if (kind === "compact") return this.compactIfFull(threadId);
        const next = this.nextQueued(threadId, held);
        if (next) this.sendQueued(threadId, next);
      } catch (err) {
        console.error(`[turns] ${kind} for ${threadId}`, err);
      }
    });
    this.followUps.set(threadId, { kind, timer, held });
  }

  private publishQueue(threadId: string) {
    this.bus.publish({ type: "thread.queue", threadId, queue: this.queue(threadId) });
  }

  /**
   * Answers an approval card. `remember` with "allow" keeps the tool allowed on this thread
   * (saved, so it survives a restart), and answers the same tool's other open cards too.
   */
  respondApproval(threadId: string, requestId: string, decision: ApprovalDecision, remember = false): boolean {
    const turn = this.running.get(threadId);
    const settle = turn?.pending.get(requestId);
    if (!turn || !settle) return false;
    const toolName = turn.approvals.get(requestId)?.toolName;
    settle(decision === "allow" ? "allowed" : "denied");
    if (remember && decision === "allow" && toolName) {
      this.allowTool(threadId, toolName);
      for (const other of [...turn.approvals.values()]) {
        if (other.toolName === toolName) turn.pending.get(other.requestId)?.("allowed");
      }
    }
    return true;
  }

  /** Tools allowed for the whole thread ("Allow for this thread"). */
  allowedTools(threadId: string): string[] {
    return this.store.getSetting<string[]>(allowKey(threadId)) ?? [];
  }

  /** The same, as the cards named them: a verb stands for all its calls, an MCP tool keeps its whole name. */
  allowedNames(threadId: string): string[] {
    const tools = this.allowedTools(threadId);
    if (!tools.length) return [];
    const asked = this.store.listEventsOfType(threadId, "approval.requested").map(({ payload }) => payload as ApprovalRequest);
    const titles = new Map(asked.map(({ toolName, title }) => [toolName, title]));
    const names = tools.map((tool) => titles.get(tool) ?? tool);
    return [...new Set(names.map((name) => (name.startsWith("MCP · ") ? name : name.split(" · ")[0]!)))];
  }

  allowTool(threadId: string, toolName: string) {
    const tools = this.allowedTools(threadId);
    if (!tools.includes(toolName)) this.store.setSetting(allowKey(threadId), [...tools, toolName]);
  }

  /** Asks again about this tool from now on. */
  disallowTool(threadId: string, toolName: string) {
    this.store.setSetting(allowKey(threadId), this.allowedTools(threadId).filter((name) => name !== toolName));
  }

  /** The same for every tool. */
  askAgain(threadId: string) {
    this.store.deleteSetting(allowKey(threadId));
  }

  /** Why the thread's last turn failed, null when it did not. */
  lastFailure(thread: Thread): string | null {
    if (thread.status !== "error") return null;
    const failed = this.store.listEventsOfType(thread.id, "turn.failed").at(-1);
    return (failed?.payload as { error?: string } | undefined)?.error ?? null;
  }

  /** Tokens and cost of the thread's finished turns, from the event log. */
  threadUsage(threadId: string): ThreadUsage {
    const total: ThreadUsage = { turns: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null };
    for (const e of this.store.listEventsByTypes(threadId, ["turn.completed", "turn.interrupted", "compaction"])) {
      const payload = e.payload as { usage?: TurnUsage; submitted?: boolean } | null;
      const usage = payload?.usage;
      if (!usage || payload.submitted === false) continue;
      const tokens = {
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        cacheReadTokens: usage.cacheReadTokens ?? 0,
        cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      };
      if (e.type !== "compaction") total.turns += 1;
      total.inputTokens += tokens.inputTokens;
      total.outputTokens += tokens.outputTokens;
      total.cacheReadTokens += tokens.cacheReadTokens;
      total.cacheWriteTokens += tokens.cacheWriteTokens;
      const cost = usage.costUsd ?? estimateCost(usage.model, tokens, e.createdAt);
      if (cost != null) total.costUsd = (total.costUsd ?? 0) + cost;
    }
    return total;
  }

  /** `queueId`: the message comes from the queue, which it leaves as its turn starts, with its files already `stored`. */
  send(
    threadId: string,
    text: string,
    attachments: AttachmentInput[] = [],
    { origin, design, answerTo, turnId = newId("turn"), queueId, stored: kept, receipt }: MessageExtras & { turnId?: string; queueId?: string; stored?: StoredAttachment[]; receipt?: SendReceipt } = {},
  ): { turnId: string; messageId: string } {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
    this.gate.assertOpen(thread.projectId);
    if (this.running.has(threadId)) throw new RpcError("conflict", "A turn is already running on this thread");
    if (!text.trim() && !attachments.length && !kept?.length) throw new RpcError("bad_request", "Empty message");
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new RpcError("not_found", "Project not found");
    const adapter = this.providers.get(thread.providerId);
    if (!adapter) throw new RpcError("bad_request", `Unknown provider: ${thread.providerId}`);
    const cwd = thread.cwd || project.path;
    if (!existsSync(cwd)) throw new RpcError("bad_request", `Working folder not found: ${cwd}`);
    this.assertTakesTurns(thread);

    // A failed configuration read must leave a queued message and its thread untouched.
    const confined = thread.bakuId !== null;
    const yumeMcp = this.opts.yumeMcp?.(threadId) ?? null;
    const mcpServers = confined ? [] : agentServers(this.store.listMcpServers(), yumeMcp?.url);
    const isFirst = thread.title === "New thread" && !this.store.lastMessage(threadId) && !this.store.getSetting(titleKey(threadId));
    const interactive = !thread.bakuId && !origin;
    const scratchDir = mkdtempSync(join(tmpdir(), "yume-turn-"));
    let saved;
    try {
      // A stopped daemon leaves either the queued message or the start of its turn.
      saved = this.saveWithAttachments(threadId, kept ?? attachments, (stored) => {
        const userParts: MessagePart[] = [
          ...(origin ? [{ kind: "origin" as const, ...origin }] : []),
          ...(design ? [{ kind: "design" as const, of: design }] : []),
          ...(answerTo ? [{ kind: "answer" as const, to: answerTo }] : []),
          ...(text.trim() ? [{ kind: "text" as const, text }] : []),
          ...stored.map((a): MessagePart => ({ kind: "attachment", name: a.name, mime: a.mime, size: a.size, path: a.path })),
        ];
        if (queueId) this.store.removeQueued(queueId);
        const userMessage = this.store.insertMessage({ threadId, turnId, role: "user", parts: userParts, state: "complete" });
        const started = this.store.updateThread(threadId, {
          status: "running",
          ...(isFirst ? { title: titleFrom(text) ?? titleFrom(stored[0]?.name ?? "") ?? "New thread" } : {}),
        });
        const assistant = this.store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: "streaming" });
        if (receipt) this.store.saveReceipt({ threadId, ...receipt, result: { status: "started", turnId, messageId: assistant.id } });
        this.store.appendEvent(threadId, turnId, "turn.started", { providerId: thread.providerId, model: thread.model, mode: thread.mode, effort: thread.effort });
        assistant.providerId = thread.providerId;
        return { userMessage, started, assistant, stored };
      });
    } catch (err) {
      // The agent never started, so its scratch folder is still empty.
      attempt(threadId, () => rmdirSync(scratchDir));
      throw err;
    }
    const { userMessage, started, assistant, stored } = saved;
    this.bus.publish({ type: "message.created", message: userMessage });
    this.publishThread(started);
    this.bus.publish({ type: "message.created", message: assistant });

    const ctrl = new AbortController();
    const assembler = new MessageAssembler(assistant, (e) => this.bus.publish(e), (sources) => storeToolImages(sources, cwd, this.opts.dataDir, threadId));
    let finishTurn!: () => void;
    const shellRuns = new ShellRuns((run, key) => this.store.logUsage("cursor", run.model, run.usage, Date.now(), `${turnId}:${key}`));
    const turn: ActiveTurn = {
      turnId,
      origin,
      ctrl,
      assembler,
      pending: new Map(),
      approvals: new Map(),
      shellRuns,
      steered: false,
      done: new Promise((r) => (finishTurn = r)),
    };
    let drainAfter = false;
    let completed = false;
    // What can fail was done before: without its agent, nothing would ever free the thread.
    this.begin(threadId, turn);
    this.bus.publish({ type: "turn.started", threadId, turnId, at: Date.now() });

    let usage: TurnUsage | undefined;
    /** Exact model the agent says it ran (the thread may hold an alias or nothing). */
    let served: string | undefined;
    /** The provider accepted the prompt or delivered part of an answer. */
    let submitted = false;
    const saver = new ReplySaver(() => this.store.saveMessage(assembler.message));
    const toolCategories = new Map<string, string | undefined>();

    const onEvent = (e: ProviderEvent) => {
      submitted ||= e.type === "submitted" || e.type === "text.delta" || e.type === "text" || e.type === "reasoning.delta";
      switch (e.type) {
        case "submitted":
          return;
        case "session":
          this.openSession(threadId, thread.providerId, e.sessionId);
          // The CLI says which model really runs: alias ("opus") or default ("") → exact version.
          if (e.model) served = e.model;
          if (e.model && !e.resumed && e.model !== (thread.model ?? "")) this.opts.learn?.resolution(thread.providerId, thread.model ?? "", e.model);
          return;
        case "models":
          this.opts.learn?.models(thread.providerId, e.models);
          return;
        case "efforts":
          this.opts.learn?.efforts(thread.providerId, e.model, e.efforts);
          return;
        case "quota":
          this.opts.learn?.quota(thread.providerId, e.quota);
          return;
        case "usage": {
          const delta = e.cumulative ? this.shareOf(thread, e.usage) : e.usage;
          // Some CLIs send a final stats envelope, even when setup fails before the prompt.
          submitted ||= [delta.inputTokens, delta.outputTokens, delta.cacheReadTokens, delta.cacheWriteTokens, delta.costUsd].some((n) => (n ?? 0) > 0);
          usage = { ...usage, ...stripUndefined(delta) };
          return;
        }
        case "window":
          this.recordContext(threadId, thread.providerId, e);
          return;
        case "raw":
          this.bus.publish({ type: "terminal.output", threadId, turnId, data: e.data });
          return;
        case "error":
          return;
        case "tool.start":
          if (e.category === "command" && e.name !== "setup") shellRuns.start(e.toolId, e.input);
          // Paths shown relative to the thread's folder.
          e = { ...e, title: relativeTitle(e.title, cwd), ...((thread.bakuId ? this.describeBakuTool(thread, e) : describeArtifactCall(e)) ?? describeReading(e)) };
          toolCategories.set(e.toolId, e.category);
          break;
        case "tool.skipped":
          shellRuns.drop(e.toolId);
          return;
        case "tool.end": {
          const { unconfirmed, ...display } = e;
          if (unconfirmed || toolCategories.get(e.toolId) !== "command") shellRuns.drop(e.toolId);
          else shellRuns.end(e.toolId, e.output, e.isError);
          e = display.output === undefined ? display : { ...display, output: truncate(display.output) };
          if (TOUCHES_GIT.has(toolCategories.get(e.toolId) ?? "")) this.bus.publish({ type: "git.changed", threadId });
          break;
        }
        case "context":
          this.store.appendEvent(threadId, turnId, "context.shared", e.part);
          break;
        case "compaction":
          e = this.recordCompaction(threadId, thread.providerId, e);
          if (e.status === "done") briefed = noted = null;
          break;
      }
      assembler.apply(e);
      const step = e.type === "tool.start" || e.type === "tool.end";
      saver.save(step);
      if (e.type === "tool.start") this.store.appendEvent(threadId, turnId, e.type, e);
      if (e.type === "tool.end") {
        // Inline bytes belong in attachment storage only, never in the event log.
        const { imageSources: _, ...payload } = e;
        this.store.appendEvent(threadId, turnId, e.type, payload);
      }
    };

    // Earlier conversation this agent has not seen: asked once by the adapter, which knows whether
    // its session is new. "unasked": a slash command went alone, so nothing counts as seen.
    let contextState: "unasked" | "given" = "unasked";
    const context = (fresh: boolean): SharedContext | null => {
      if (contextState !== "unasked") return null;
      contextState = "given";
      try {
        return this.contextFor(thread, turnId, fresh, cwd);
      } catch (err) {
        // Never a failed turn for this: the agent starts without the conversation.
        console.error(`[turns] context for ${threadId}`, err);
        return null;
      }
    };

    // The note about the other providers: for a session that does not have this version of it.
    let instructions: string | null = null;
    let noted: string | null = null;
    const note = (fresh: boolean, carried: boolean): string | null => {
      if (!instructions) return null;
      const mark = markOf(instructions);
      if (!fresh && thread.sessions?.[thread.providerId]?.note === mark) return null;
      noted = mark;
      // Until the turn ends well, nobody knows what the session holds: the next turn gives it again.
      attempt(threadId, () => this.updateSession(threadId, thread.providerId, { note: undefined }));
      return fresh && carried ? null : `${instructions}\n\n`;
    };

    // The brief of a Baku: for a new session, one that has an older version of it, or one that was compacted since.
    let briefed: string | null = null;
    const brief = (fresh: boolean): string | null => {
      const wanted = this.baku?.brief(thread) ?? null;
      const mark = wanted && markOf(wanted);
      if (!mark || (!fresh && thread.sessions?.[thread.providerId]?.brief === mark)) return null;
      briefed = mark;
      return wanted;
    };

    const hasTools = yumeMcp !== null && !confined && adapter.descriptor.capabilities.mcp;
    const prompt = [
      ...(origin ? [introduce(origin)] : []),
      text,
      ...(design ? [askForDesign(design, hasTools)] : []),
      ...(answerTo ? ["(Sent with the interface you drew.)"] : []),
    ].join("\n\n");
    const startedAt = Date.now();
    const emit = (e: ProviderEvent) => attempt(threadId, () => onEvent(e));
    const work = async () => {
      const setupFailure = await this.setUpWorktree(thread, project, ctrl.signal, emit);
      // Stopped before the agent did anything: a rewind has nothing to put back.
      if (ctrl.signal.aborted) return;
      // Neither a checkpoint nor an agent in a repository that took its place.
      if (thread.worktree) {
        await worktreeTop(project.path, thread.worktree);
        await this.markOlderWorktree(threadId);
      }
      // After the setup: a rewind must not undo it.
      const [, efforts, found] = await Promise.all([
        this.checkpoint(thread, turnId),
        this.providers.efforts(thread.providerId, thread.model).catch(() => undefined),
        this.noteFor(thread, adapter, yumeMcp !== null),
      ]);
      if (ctrl.signal.aborted) return;
      instructions = found;
      await adapter.runTurn({
        threadId,
        turnId,
        cwd,
        projectDir: project.path,
        prompt: setupFailure ? `${prompt}\n\n${setupFailure}` : prompt,
        model: thread.model,
        mode: thread.mode,
        // Never a level the model does not offer: the closest one, or none.
        effort: effectiveEffort(thread.effort, efforts),
        sessionId: thread.providerSessionId,
        confined,
        instructions,
        note,
        yumeTools: (reached) => void (reached ? this.withoutTools.delete(thread.providerId) : this.withoutTools.add(thread.providerId)),
        brief,
        context,
        // Each provider decides what it can inject (ACP detected on the fly, CLIs without MCP, ...).
        mcpServers,
        attachments: stored,
        yumeMcp,
        scratchDir,
        requestApproval: (req) => this.requestApproval(threadId, req),
        signal: ctrl.signal,
        emit,
      });
    };
    void work()
      .then(
        () => {
          const interrupted = ctrl.signal.aborted;
          const counted = submitted || (!interrupted && usage !== undefined);
          // Queue: continue after a completed turn, or after a turn interrupted for a "steer" message.
          drainAfter = !interrupted || turn.steered;
          completed = !interrupted;
          if (interrupted) assembler.apply({ type: "text", text: turn.steered ? STEERED : INTERRUPTED });
          const final = { ...usage, durationMs: usage?.durationMs ?? Date.now() - startedAt };
          const wallMs = Date.now() - assistant.createdAt;
          const waits = waitDurations(this.store.replyWaits(threadId, turnId));
          assembler.finish("complete", turnStats(final, waits.get(turnId), wallMs));
          this.store.saveMessage(assembler.message);
          if (counted) this.store.logUsage(thread.providerId, final.model ?? served ?? thread.model, final, Date.now(), turnId);
          this.bus.publish({ type: "turn.completed", threadId, turnId, usage: final, at: Date.now(), ...(interrupted ? { interrupted } : {}) });
          this.store.appendEvent(threadId, turnId, interrupted ? "turn.interrupted" : "turn.completed", { usage: final, wallMs, submitted: counted });
          this.publishThread(this.store.updateThread(threadId, { status: "idle" }));
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          drainAfter = turn.steered;
          if (submitted) this.store.logUsage(thread.providerId, usage?.model ?? served ?? thread.model, usage, Date.now(), turnId);
          assembler.finish("error");
          this.store.saveMessage(assembler.message);
          this.bus.publish({ type: "turn.failed", threadId, turnId, error: message, at: Date.now() });
          this.store.appendEvent(threadId, turnId, "turn.failed", { error: message });
          this.publishThread(this.store.updateThread(threadId, { status: "error" }));
        },
      )
      .finally(() => {
        saver.stop();
        // First, in case the rest fails (full disk, folder still held by a program the agent left).
        this.running.delete(threadId);
        finishTurn();
        attempt(threadId, () => rmSync(scratchDir, { recursive: true, force: true }));
        if (drainAfter && this.queues.get(threadId)?.length) this.schedule(threadId, "queue");
        else if (completed) {
          this.schedule(threadId, "compact");
          if (interactive && this.opts.replySuggestions?.()) {
            const answer = assembler.message.parts.map((part) => part.kind === "text" ? part.text : "").join("").trim();
            void writeLine(this.providers, thread.providerId, text, answer).then((line) => {
              if (!line || !this.opts.replySuggestions?.()) return;
              const current = this.store.getThread(threadId);
              if (current?.providerId === thread.providerId && !current.archivedAt && this.store.lastMessage(threadId)?.id === assistant.id) {
                this.bus.publish({ type: "reply.suggested", threadId, messageId: assistant.id, text: line });
              }
            }).catch(() => {});
          }
        }
        for (const settle of turn.pending.values()) settle("expired");
        // The agent's session has now seen the thread up to here (unless its context was held back).
        const latest = this.store.getThread(threadId);
        const own = latest?.sessions?.[thread.providerId];
        if (latest && own && contextState === "given") {
          const last = this.store.lastMessage(threadId);
          const session = { ...own, seenMessageId: last?.id ?? null, ...(briefed ? { brief: briefed } : {}), ...(noted && completed ? { note: noted } : {}) };
          this.store.updateThread(threadId, { sessions: { ...latest.sessions, [thread.providerId]: session } });
        }
        this.bus.publish({ type: "git.changed", threadId });
      })
      // Bookkeeping failures (database, listeners) are logged: they must never take the daemon down.
      .catch((err: unknown) => console.error(`[turns] ${threadId}`, err));

    if (isFirst && interactive) {
      void writeLine(this.providers, thread.providerId, text).then((title) => {
        if (!title) return;
        const current = this.store.getThread(threadId);
        if (current?.title === started.title && !this.store.getSetting(titleKey(threadId)) && this.store.getMessage(threadId, userMessage.id)) {
          this.publishThread(this.store.updateThread(threadId, { title, updatedAt: current.updatedAt }));
        }
      }).catch(() => {});
    }
    return { turnId, messageId: assistant.id };
  }

  /** The note about the other providers that the thread's next turn goes with. */
  async agentNote(threadId: string): Promise<string | null> {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
    const adapter = this.providers.get(thread.providerId);
    if (!adapter || this.withoutTools.has(thread.providerId)) return null;
    return this.noteFor(thread, adapter, Boolean(this.opts.yumeMcp?.(threadId)));
  }

  /** Null for a Baku, and for an agent that cannot reach Yume's tools: it could not act on it. Never fails a turn. */
  private async noteFor(thread: Thread, adapter: ProviderAdapter, yumeTools: boolean): Promise<string | null> {
    const settings = this.opts.providerSettings?.();
    if (!settings || thread.bakuId || !yumeTools) return null;
    try {
      const providers = await this.providers.list();
      // Read after the list: detection says whether this CLI takes MCP servers.
      if (!adapter.descriptor.capabilities.mcp) return null;
      const project = this.store.getProject(thread.projectId);
      return agentNote({
        providers,
        own: thread.providerId,
        // Either one restricts.
        allowed: settings.crossProvider !== false && thread.crossProvider !== false,
        rules: settings.modelRules ?? DEFAULT_MODEL_RULES,
        projectId: project && !project.scratch ? project.id : null,
        worktree: thread.worktree !== null,
      });
    } catch (err) {
      console.error(`[turns] agent note for ${thread.id}`, err);
      return null;
    }
  }

  /**
   * Has the agent summarize its session. The thread's session is held meanwhile: messages are
   * queued and go out right after, "Send now" and an interrupt stop the compaction (the session
   * then stays as it was).
   */
  async compact(threadId: string): Promise<CompactOutcome> {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
    this.gate.assertOpen(thread.projectId);
    if (this.running.has(threadId)) throw new RpcError("conflict", "A turn is already running on this thread");
    this.assertTakesTurns(thread);
    const adapter = this.providers.get(thread.providerId);
    if (!adapter?.descriptor.capabilities.compact) throw new RpcError("bad_request", `${adapter?.descriptor.label ?? thread.providerId} cannot compact on request`);
    if (!thread.providerSessionId) return "nothing";
    const cwd = thread.cwd || this.store.getProject(thread.projectId)?.path || "";
    if (!existsSync(cwd)) throw new RpcError("bad_request", `Working folder not found: ${cwd}`);

    const turnId = newId("turn");
    const ctrl = new AbortController();
    const pending = this.followUps.get(threadId);
    let finishTurn!: () => void;
    const turn: ActiveTurn = {
      turnId,
      ctrl,
      assembler: null,
      // A scheduled delivery still belongs to the preceding reply. Otherwise current drafts are paused.
      held: pending?.kind === "queue" ? pending.held : new Set(this.queues.get(threadId)?.map((m) => m.id)),
      pending: new Map(),
      approvals: new Map(),
      steered: false,
      done: new Promise((r) => (finishTurn = r)),
    };
    let result: CompactionEvent | undefined;
    let usage: TurnUsage | undefined;
    const emit = (e: ProviderEvent) => {
      if (e.type === "window") this.recordContext(threadId, thread.providerId, e);
      else if (e.type === "compaction") result = this.recordCompaction(threadId, thread.providerId, e);
      else if (e.type === "usage") usage = e.cumulative ? this.shareOf(thread, e.usage) : e.usage;
      else if (e.type === "quota") this.opts.learn?.quota(thread.providerId, e.quota);
    };
    const yumeMcp = this.opts.yumeMcp?.(threadId) ?? null;
    const scratchDir = mkdtempSync(join(tmpdir(), "yume-turn-"));
    try {
      const compacting = this.store.updateThread(threadId, { status: "compacting", updatedAt: thread.updatedAt });
      this.begin(threadId, turn);
      this.publishThread(compacting);
      if (thread.worktree) await worktreeTop(this.store.getProject(thread.projectId)!.path, thread.worktree);
      const efforts = await this.providers.efforts(thread.providerId, thread.model).catch(() => undefined);
      // A compacted Claude Code session records its system prompt again: with the note.
      const instructions = await this.noteFor(thread, adapter, yumeMcp !== null);
      if (ctrl.signal.aborted) return "cancelled";
      await adapter.runTurn({
        threadId,
        turnId,
        cwd,
        prompt: "",
        compact: true,
        instructions,
        model: thread.model,
        mode: thread.mode,
        effort: effectiveEffort(thread.effort, efforts),
        sessionId: thread.providerSessionId,
        // Same tools as in a turn, so that the agent still finds its prompt in the cache.
        confined: thread.bakuId !== null,
        mcpServers: thread.bakuId ? [] : agentServers(this.store.listMcpServers(), yumeMcp?.url),
        yumeMcp,
        attachments: [],
        scratchDir,
        requestApproval: async () => "deny",
        signal: ctrl.signal,
        emit: (e) => attempt(threadId, () => emit(e)),
      });
      if (result?.status === "failed") throw new Error(`${adapter.descriptor.label} could not compact the context`);
      if (result?.status !== "done") return ctrl.signal.aborted ? "cancelled" : "nothing";

      const { beforeTokens, afterTokens } = result;
      const part: MessagePart = { kind: "compaction", status: "done", beforeTokens, afterTokens };
      this.bus.publish({ type: "message.created", message: this.store.insertMessage({ threadId, turnId, role: "system", parts: [part], state: "complete" }) });
      if (usage?.models) this.store.logUsage(thread.providerId, thread.model, usage, Date.now(), turnId);
      this.store.appendEvent(threadId, turnId, "compaction", { beforeTokens, afterTokens, usage });
      this.keepAsIs.delete(threadId);
      return "done";
    } finally {
      attempt(threadId, () => rmSync(scratchDir, { recursive: true, force: true }));
      // The first write may already have failed. Only release a session this call acquired.
      if (this.running.get(threadId) === turn) {
        this.running.delete(threadId);
        finishTurn();
        if (this.nextQueued(threadId, turn.held)) this.schedule(threadId, "queue", turn.held);
        this.publishThread(this.store.updateThread(threadId, { status: thread.status, updatedAt: thread.updatedAt }));
      }
    }
  }

  /** Between two turns: compacts a nearly full context now, so the agent never has to stop for it mid-turn. */
  private compactIfFull(threadId: string) {
    if (!this.opts.autoCompact?.() || this.keepAsIs.has(threadId)) return;
    const thread = this.store.getThread(threadId);
    if (!thread || thread.archivedAt || !this.isNearlyFull(thread)) return;
    if (!this.providers.get(thread.providerId)?.descriptor.capabilities.compact) return;
    this.compact(threadId).then(
      (outcome) => {
        const after = this.store.getThread(threadId);
        if (outcome === "nothing" || (outcome === "done" && after && this.isNearlyFull(after))) this.keepAsIs.add(threadId);
      },
      (err: unknown) => {
        this.keepAsIs.add(threadId);
        console.error(`[turns] background compaction of ${threadId}`, err);
      },
    );
  }

  private isNearlyFull(thread: Thread): boolean {
    const context = thread.sessions?.[thread.providerId]?.context;
    const limit = context && contextLimit(context);
    return Boolean(limit && context.usedTokens >= limit * BACKGROUND_COMPACT_AT);
  }

  /** The agent told which session it runs. A new one has seen nothing yet: the end of the turn says how far it got. */
  private openSession(threadId: string, providerId: string, sessionId: string) {
    const thread = this.store.getThread(threadId);
    const known = thread?.sessions?.[providerId];
    if (!thread || (thread.providerSessionId === sessionId && known?.sessionId === sessionId)) return;
    const entry = known?.sessionId === sessionId ? known : { sessionId, seenMessageId: null };
    this.store.updateThread(threadId, { providerSessionId: sessionId, sessions: { ...thread.sessions, [providerId]: entry } });
  }

  private updateSession(threadId: string, providerId: string, patch: Partial<AgentSession>): Thread | null {
    const thread = this.store.getThread(threadId);
    const session = thread?.sessions?.[providerId];
    if (!thread || !session) return null;
    return this.store.updateThread(threadId, { sessions: { ...thread.sessions, [providerId]: { ...session, ...patch } }, updatedAt: thread.updatedAt });
  }

  private recordContext(threadId: string, providerId: string, report: Partial<ContextUsage> & { type?: string }) {
    const { type: _type, ...fields } = report;
    const known = this.store.getThread(threadId)?.sessions?.[providerId]?.context;
    const context: ContextUsage = { usedTokens: 0, windowTokens: null, ...known, ...stripUndefined(fields) };
    if (JSON.stringify(context) === JSON.stringify(known)) return;
    const updated = this.updateSession(threadId, providerId, { context });
    if (updated) this.publishThread(updated);
  }

  private describeBakuTool(thread: Thread, e: Extract<ProviderEvent, { type: "tool.start" }>) {
    // "mcp__yume__click" from Claude Code, "MCP · yume · click" as a title from the others.
    const name = /^mcp__yume__(\w+)$/.exec(e.name)?.[1] ?? /\byume\b\W+(\w+)$/.exec(e.title)?.[1];
    return (name && this.baku?.describeTool(thread, name, (e.input ?? {}) as Record<string, unknown>)) || null;
  }

  /** Completes the agent's report with the size known before, and moves the gauge to the size after. */
  private recordCompaction(threadId: string, providerId: string, e: CompactionEvent): CompactionEvent {
    const turn = this.running.get(threadId);
    // Codex gives the new size before the end: the old one is noted at the start.
    if (e.status === "running" && turn) turn.sizeBefore = this.store.getThread(threadId)?.sessions?.[providerId]?.context?.usedTokens;
    if (e.status !== "done") return e;
    const before = e.beforeTokens ?? turn?.sizeBefore;
    // The summary may have lost the note, or the brief of a Baku: they go with the next message.
    this.updateSession(threadId, providerId, { brief: undefined, note: undefined });
    if (e.afterTokens !== undefined) this.recordContext(threadId, providerId, { usedTokens: e.afterTokens });
    return { ...e, beforeTokens: before };
  }

  /** What this turn adds to an agent's session totals (`thread`: as it was before the turn). */
  private shareOf(thread: Thread, usage: TurnUsage): TurnUsage {
    const session = this.store.getThread(thread.id)?.sessions?.[thread.providerId];
    if (!session) return usage;
    this.updateSession(thread.id, thread.providerId, { totals: { costUsd: usage.costUsd, models: usage.models, apiMs: usage.apiMs } });
    return session.sessionId === thread.providerSessionId ? turnShare(usage, session.totals) : usage;
  }

  /**
   * First turn in a worktree just checked out: copies the files git ignores and runs the install command of
   * the project, shown as calls of the reply. Returns what to tell the agent when it fails. Only a folder that is
   * not the worktree any more fails the turn. Stopped halfway, or there, it starts again with the next turn.
   */
  private async setUpWorktree(thread: Thread, project: Project, signal: AbortSignal, emit: (e: ProviderEvent) => void): Promise<string | null> {
    const { worktree } = thread;
    if (!worktree?.bare) return null;
    const { copy = [], install = null } = project.setup ?? {};
    const step = async (title: string, input: unknown, work: () => Promise<{ ok: boolean; warning?: boolean; code?: number | null; output: string }>) => {
      const toolId = newId("setup");
      emit({ type: "tool.start", toolId, name: "setup", title, input, category: "command" });
      let lost: LostWorktree | undefined;
      const result = await work().catch((err: unknown) => {
        if (err instanceof LostWorktree) lost = err;
        return { ok: false, warning: false, code: null, output: err instanceof Error ? err.message : String(err) };
      });
      emit({ type: "tool.end", toolId, output: result.output, isError: !result.ok, warning: result.warning });
      if (lost) throw lost;
      return result;
    };
    if (copy.length) {
      await step(`Copy · ${copy.join(", ")}`, { files: copy }, async () => {
        const { copied, excluded, problems } = await copyIgnored(project.path, worktree, copy, signal);
        return { ok: !problems.length, warning: !problems.length && excluded.length > 0, output: [...copied, ...excluded, ...problems].join("\n") };
      });
    }
    let failure: string | null = null;
    if (install && !signal.aborted) {
      const { ok, code } = await step(`Run · ${install}`, { command: install }, async () => {
        await worktreeTop(project.path, worktree);
        return runCommand(install, { cwd: worktree.path, env: { YUME_PROJECT_DIR: project.path }, signal });
      });
      // Neither the command nor its output: they may hold secrets, or text a dependency wrote for the agent to obey.
      if (!ok) failure = `(Before you started, Yume ran the install command of this project here, and it failed${code == null ? "" : ` with exit code ${code}`}. The user can read its output in Yume.)`;
    }
    if (signal.aborted) return null;
    const { bare: _bare, ...ready } = worktree;
    attempt(thread.id, () => this.publishThread(this.store.updateThread(thread.id, { worktree: ready })));
    return failure;
  }

  /** A worktree an older Yume made goes by its branch only: marked, it is still known once the agent has moved to another one. */
  private async markOlderWorktree(threadId: string): Promise<void> {
    const thread = this.store.getThread(threadId);
    if (!thread?.worktree || thread.worktree.mark) return;
    const worktree = await markWorktree(thread.worktree);
    attempt(threadId, () => this.store.updateThread(threadId, { worktree, updatedAt: thread.updatedAt }));
  }

  /** Worktree threads: the files as they are before the turn, so a rewind can put them back. Never fails the turn. */
  private async checkpoint(thread: Thread, turnId: string): Promise<void> {
    if (!thread.worktree) return;
    const ref = checkpointRef(thread.id, turnId);
    try {
      await takeCheckpoint(thread.worktree.path, ref);
      this.store.appendEvent(thread.id, turnId, "checkpoint", { ref });
    } catch (err) {
      console.error(`[turns] checkpoint for ${thread.id}`, err);
    }
  }

  /**
   * Messages the thread's agent missed, as a prompt prefix and a notice. `fresh`: its session is new,
   * so it missed everything; otherwise only what came after it last ran (another agent's turns).
   */
  private contextFor(thread: Thread, turnId: string, fresh: boolean, cwd: string): SharedContext | null {
    const earlier = this.store.listMessages(thread.id).filter((m) => m.turnId !== turnId && m.state !== "streaming");
    const missed = fresh ? earlier : missedSince(earlier, thread.sessions?.[thread.providerId]);
    if (!missed.some((m) => m.role !== "system")) return null;

    const ran = new Map<string, { providerId: string; model: string | null }>();
    for (const e of this.store.listEventsOfType(thread.id, "turn.started")) {
      const p = e.payload as { providerId?: string; model?: string | null };
      if (e.turnId && p.providerId) ran.set(e.turnId, { providerId: p.providerId, model: p.model ?? null });
    }
    const agentOf = (m: Message) => {
      const id = (m.turnId && ran.get(m.turnId)?.providerId) || "agent";
      return this.providers.get(id)?.descriptor.label ?? id;
    };
    const authorOf = (m: Message) => {
      const model = m.turnId ? ran.get(m.turnId)?.model : null;
      return model ? `${agentOf(m)} (${prettyModelId(model)})` : agentOf(m);
    };

    // Sharing off keeps one agent's replies away from another vendor. Its own replies (a rewind
    // drops the sessions) and the user's messages can still go back to it.
    const foreign = missed.some((m) => m.role === "assistant" && (m.turnId ? ran.get(m.turnId)?.providerId : undefined) !== thread.providerId);
    if (foreign && this.opts.shareContext && !this.opts.shareContext()) {
      const agents = [...new Set(missed.filter((m) => m.role === "assistant").map(agentOf))];
      return { text: "", tail: "", part: { kind: "context", shared: false, agents, messages: 0, omitted: 0, tokens: 0 } };
    }

    const dir = join(this.opts.dataDir, "attachments", thread.id);
    const file = join(dir, `context-${turnId}.md`);
    const handoff = buildHandoff({
      messages: missed,
      authorOf,
      agentOf,
      fresh,
      cwd,
      branch: thread.worktree?.branch ?? null,
      file,
    });
    if (!handoff) return null;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, handoff.full);
    return {
      text: handoff.text,
      tail: handoff.tail,
      part: {
        kind: "context",
        shared: true,
        agents: handoff.agents,
        messages: handoff.messages - handoff.omitted,
        omitted: handoff.omitted,
        tokens: Math.round(handoff.text.length / 4),
      },
    };
  }

  /** The files of a message found in the queue. The first Nightly that kept the queue wrote their content in the database. */
  private storedFiles({ id, threadId }: { id: string; threadId: string }, files: (StoredAttachment | AttachmentInput)[]): StoredAttachment[] {
    if (files.every((f) => "path" in f)) return files;
    return this.saveWithAttachments(threadId, files, (stored) => {
      this.store.setQueuedFiles(id, stored);
      return stored;
    });
  }

  /** Copy new files before the transaction. Existing queue files survive a failed promotion or migration. */
  private saveWithAttachments<T>(threadId: string, inputs: (StoredAttachment | AttachmentInput)[], save: (files: StoredAttachment[]) => T): T {
    const created: StoredAttachment[] = [];
    try {
      const files = inputs.map((a) => {
        if (!("dataBase64" in a)) return a;
        const data = Buffer.from(a.dataBase64, "base64");
        const path = attachmentPath(this.opts.dataDir, threadId, a.name);
        const file = { name: a.name, mime: a.mime || "application/octet-stream", size: data.length, path, isImage: a.mime.startsWith("image/") };
        const folder = dirname(path);
        mkdirSync(dirname(folder), { recursive: true });
        mkdirSync(folder);
        // The folder is ours. A failed write may already have left a partial file in it.
        created.push(file);
        writeFileSync(path, data);
        return file;
      });
      return this.store.together(() => save(files));
    } catch (err) {
      dropFiles(created);
      throw err;
    }
  }

  private publishThread(thread: Thread) {
    this.bus.publish({ type: "thread.updated", thread });
  }
}

/** Builds the assistant message part by part and emits the matching ThreadEvents. */
export class MessageAssembler {
  readonly message: Message;
  private readonly toolIndex = new Map<string, number>();

  constructor(
    message: Message,
    private readonly emit: (e: DaemonEvent) => void,
    private readonly saveImages?: (sources: string[]) => import("@yume/protocol").ToolImage[],
  ) {
    this.message = { ...message, parts: [...message.parts] };
  }

  private files?: Set<string>;

  hasFile(path: string) {
    if (!this.files) {
      this.files = new Set();
      collectFileReferences(this.message, this.files);
    }
    return this.files.has(path);
  }

  private publish(event: DaemonEvent) {
    this.files = undefined;
    this.emit(event);
  }

  apply(e: ProviderEvent) {
    const parts = this.message.parts;
    const base = { threadId: this.message.threadId, messageId: this.message.id };
    switch (e.type) {
      case "text.delta":
      case "reasoning.delta": {
        if (!e.text) return;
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
        // Same tool announced again (title or diff refined along the way): update in place.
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
        const sources = e.imageSources ?? (prev.category === "read" ? readImages(prev.input) : undefined);
        const images = !e.isError && sources && this.saveImages?.(sources);
        const part: MessagePart = { ...prev, ...(images ? { images } : {}), output: e.output, status: e.isError ? "error" : "done", ...(e.warning ? { warning: true } : {}), ...(e.diff ? { diff: e.diff } : {}) };
        parts[index] = part;
        this.publish({ type: "message.part", ...base, partIndex: index, part });
        return;
      }
      case "context": {
        // Always first: it tells what the agent knew before it started writing.
        parts.unshift(e.part);
        for (const [id, i] of this.toolIndex) this.toolIndex.set(id, i + 1);
        parts.forEach((part, partIndex) => this.publish({ type: "message.part", ...base, partIndex, part }));
        return;
      }
      case "compaction": {
        const { type: _type, ...rest } = e;
        const part: MessagePart = { kind: "compaction", ...rest };
        const open = parts.findIndex((p) => p.kind === "compaction" && p.status === "running");
        const partIndex = open < 0 ? parts.length : open;
        parts[partIndex] = part;
        this.publish({ type: "message.part", ...base, partIndex, part });
        return;
      }
    }
  }

  /** Adds (or replaces) an approval card in the message. */
  upsertApproval(part: Extract<MessagePart, { kind: "approval" }>) {
    this.put(part, (p) => p.kind === "approval" && p.requestId === part.requestId);
  }

  /** Replaces the part `same` finds, else adds this one at the end. */
  put(part: MessagePart, same: (p: MessagePart) => boolean) {
    const parts = this.message.parts;
    const found = parts.findIndex(same);
    const index = found < 0 ? parts.length : found;
    parts[index] = part;
    this.publish({ type: "message.part", threadId: this.message.threadId, messageId: this.message.id, partIndex: index, part });
  }

  setApprovalStatus(requestId: string, status: Extract<MessagePart, { kind: "approval" }>["status"]) {
    const prev = this.message.parts.find((p) => p.kind === "approval" && p.requestId === requestId);
    if (prev?.kind === "approval") this.upsertApproval({ ...prev, status });
  }

  finish(state: Message["state"], stats?: Message["turnStats"]) {
    // A tool still "running" at the end of the turn is considered finished; a compaction was cut short.
    this.message.parts.forEach((p, i) => {
      if ((p.kind === "tool" || p.kind === "compaction") && p.status === "running") {
        const part: MessagePart = p.kind === "tool" ? { ...p, status: state === "error" ? "error" : "done" } : { ...p, status: "failed" };
        this.message.parts[i] = part;
        this.publish({ type: "message.part", threadId: this.message.threadId, messageId: this.message.id, partIndex: i, part });
      }
    });
    this.message.state = state;
    this.publish({ type: "message.completed", threadId: this.message.threadId, messageId: this.message.id, state, turnStats: stats });
  }
}

/** Told to the agent, not shown: the thread already says where the message comes from. */
function introduce({ by, name }: MessageOrigin): string {
  if (by === "baku") return `(From ${name}, another Baku of the user. Answer it as your final message.)`;
  return `(Routine "${name}", ${new Date().toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" })}. The user may not be there.)`;
}

const DESIGNS: Record<DesignKind, string> = {
  any: "a design",
  page: "a web page",
  app: "an app screen, for a phone first",
  dashboard: "a dashboard",
  poster: "a poster: one composition, seen whole",
};

/** Goes after the text, which may start with a command of the agent. The user sees a tag on the message instead. */
function askForDesign(design: DesignKind, hasTools: boolean): string {
  const wanted = `The user wants ${DESIGNS[design]}, and its look matters as much as what it says.`;
  if (!hasTools) return `(${wanted} Take a position that comes from the subject, and avoid the defaults of generated pages.)`;
  return `(${wanted} Work with Yume's tools: design_skill (start, then what you need), one or two design_example, create_artifact with template "design", then look_at_artifact and update_artifact until you would sign it.)`;
}

/** Position ahead of everything that waits. */
const before = (queue: QueueEntry[]) => (queue[0]?.position ?? 1) - 1;

const titleKey = (id: string) => `title.manual.${id}`;
const allowKey = (threadId: string) => `approvals.allow.${threadId}`;

function relativeTitle(title: string, cwd: string) {
  const root = cwd.replace(/[\\/]+$/, "");
  return root ? title.split(root + "/").join("").split(root + "\\").join("") : title;
}

/** Runs what an agent's output or a timer calls: an error there (full disk) would stop the daemon. The next save makes up for it. */
function attempt(threadId: string, work: () => void) {
  try {
    work();
  } catch (err) {
    console.error(`[turns] ${threadId}`, err);
  }
}

/** Remove each unused attachment and its own folder, leaving any other files alone. */
function dropFiles(stored: StoredAttachment[]) {
  for (const { path } of stored) {
    try {
      rmSync(path, { force: true });
      rmdirSync(dirname(path));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error(`[turns] could not delete ${path}`, err);
    }
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function turnStats(usage: TurnUsage | undefined, waitMs = 0, wallMs: number): Message["turnStats"] {
  // Tool timestamps are on the daemon clock. A CLI duration can exclude approvals or setup.
  const durationMs = waitMs && wallMs > 0 ? wallMs : usage?.durationMs ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  if (durationMs <= 0 || !Number.isFinite(durationMs)) return undefined;
  if (outputTokens <= 0 || !Number.isFinite(outputTokens)) return { durationMs };
  const apiMs = usage?.apiMs && usage.apiMs > 0 && usage.apiMs <= durationMs ? usage.apiMs : undefined;
  const activeMs = apiMs ?? (durationMs - waitMs);
  if (activeMs <= 0) return { durationMs };
  const averageTps = (outputTokens * 1000) / activeMs;
  // Incomplete historical timings can leave only milliseconds for an entire reply.
  if (averageTps > 1000) return { durationMs };
  return { durationMs, averageTps, ...(apiMs ? { apiMs } : {}), ...(waitMs ? { waitMs } : {}) };
}
