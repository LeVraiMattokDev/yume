import type { Artifact } from "./artifacts.ts";
import type { Baku, BakuNote, BakuRoutine, BakuState } from "./baku.ts";
import type { Comparison } from "./compare.ts";
import type { Device, TunnelStatus } from "./devices.ts";
import type { Id, Message, MessagePart, PendingApproval, Project, QueuedMessage, Settings, TerminalSize, Thread, TurnUsage, McpServerInfo } from "./entities.ts";

/**
 * Normalized events broadcast by the daemon.
 * Each provider (Claude Code, Codex...) translates its raw output into this shared vocabulary;
 * the UI never needs to know any particular CLI's format.
 */
export type ThreadEvent =
  | { type: "thread.updated"; thread: Thread }
  | { type: "turn.started"; threadId: Id; turnId: Id; at: number }
  | { type: "message.created"; message: Message }
  /** Text appended to the end of part `partIndex` of an in-progress message. */
  | { type: "message.delta"; threadId: Id; messageId: Id; partIndex: number; kind: "text" | "reasoning"; text: string }
  /** Full replacement (or addition) of a part: useful for tools whose state changes. */
  | { type: "message.part"; threadId: Id; messageId: Id; partIndex: number; part: MessagePart }
  | { type: "message.completed"; threadId: Id; messageId: Id; state: Message["state"]; turnStats?: Message["turnStats"] }
  | { type: "reply.suggested"; threadId: Id; messageId: Id; text: string }
  /** `interrupted`: the user stopped it, or steered it elsewhere. */
  | { type: "turn.completed"; threadId: Id; turnId: Id; usage?: TurnUsage; at: number; interrupted?: boolean }
  | { type: "turn.failed"; threadId: Id; turnId: Id; error: string; at: number }
  /** Raw unstructured output from the agent CLI (stderr, non-JSON lines). */
  | { type: "terminal.output"; threadId: Id; turnId: Id; data: string }
  /** Integrated terminal stream (the thread's shell). */
  | { type: "terminal.data"; threadId: Id; terminalId: Id; data: string; size?: TerminalSize }
  | { type: "terminal.exit"; threadId: Id; terminalId: Id; exitCode: number | null }
  /** Files in the working directory probably changed: the UI reloads git status. */
  | { type: "git.changed"; threadId: Id }
  /** Rewind: this message and every later one left the thread. */
  | { type: "messages.removed"; threadId: Id; fromMessageId: Id };

export type GlobalEvent =
  | { type: "project.updated"; project: Project }
  | { type: "project.deleted"; projectId: Id }
  | { type: "thread.deleted"; threadId: Id; projectId: Id }
  | { type: "mcp.updated"; server: McpServerInfo }
  /** A thread's queue changed (added, sent, removed). */
  | { type: "thread.queue"; threadId: Id; queue: QueuedMessage[] }
  /** A thread's requests waiting for an answer changed (asked, answered, expired). The full list is `approvals.list`. */
  | { type: "thread.approvals"; threadId: Id; approvals: PendingApproval[] }
  | { type: "settings.updated"; settings: Settings }
  /** A comparison was started, renamed, lost a thread or had its winner kept. */
  | { type: "compare.updated"; comparison: Comparison }
  /** `leftThreadId`: the one contender that is not deleted, now a thread like any other. */
  | { type: "compare.deleted"; comparisonId: Id; leftThreadId: Id }
  /** Model lists or labels changed (a CLI reported a new version): reload `providers.list`. */
  | { type: "providers.changed" }
  /** Made, renamed, or given a new version. */
  | { type: "artifact.updated"; artifact: Artifact }
  | { type: "artifact.deleted"; artifactId: Id; threadId: Id }
  /** A phone was paired, removed, came or left. */
  | { type: "devices.updated"; devices: Device[] }
  | { type: "tunnel.updated"; tunnel: TunnelStatus }
  | { type: "baku.updated"; baku: Baku }
  | { type: "baku.deleted"; bakuId: Id }
  | { type: "baku.state"; state: BakuState }
  | { type: "baku.notes"; bakuId: Id; notes: BakuNote[] }
  | { type: "baku.routines"; bakuId: Id; routines: BakuRoutine[] };

/** Live screen of a Baku, only sent to the clients that watch it (`bakus.watch`). */
export type BakuScreenEvent =
  /** `data`: base64 JPEG. */
  | { type: "baku.frame"; bakuId: Id; data: string }
  /** Where the Baku points, as shares of its screen (0 to 1). */
  | { type: "baku.pointer"; bakuId: Id; x: number; y: number; click: boolean };

export type DaemonEvent = ThreadEvent | GlobalEvent | BakuScreenEvent;

/** Applies a streaming event to a list of messages (used by the UI and in tests). */
export function applyMessageEvent(messages: Message[], event: ThreadEvent): Message[] {
  switch (event.type) {
    case "message.created": {
      if (messages.some((m) => m.id === event.message.id)) return messages;
      return [...messages, event.message];
    }
    case "message.delta":
      return messages.map((m) => {
        if (m.id !== event.messageId) return m;
        const parts = [...m.parts];
        const existing = parts[event.partIndex];
        if (existing && (existing.kind === "text" || existing.kind === "reasoning")) {
          parts[event.partIndex] = { ...existing, text: existing.text + event.text };
        } else {
          parts[event.partIndex] = { kind: event.kind, text: event.text };
        }
        return { ...m, parts, updatedAt: Date.now() };
      });
    case "message.part":
      return messages.map((m) => {
        if (m.id !== event.messageId) return m;
        const parts = [...m.parts];
        parts[event.partIndex] = event.part;
        return { ...m, parts, updatedAt: Date.now() };
      });
    case "message.completed":
      return messages.map((m) => (m.id === event.messageId ? { ...m, state: event.state, turnStats: event.turnStats, updatedAt: Date.now() } : m));
    case "messages.removed": {
      const i = messages.findIndex((m) => m.id === event.fromMessageId);
      return i < 0 ? messages : messages.slice(0, i);
    }
    default:
      return messages;
  }
}

/** A new agent cannot inherit the previous agent's draft. Handle both RPC replies and live updates. */
export function dropPreviousSuggestion<T extends Record<string, unknown>>(state: { threads: Thread[]; suggestions: T }, thread: Thread) {
  if (!state.suggestions[thread.id] || state.threads.find((t) => t.id === thread.id)?.providerId === thread.providerId) return {};
  const suggestions = { ...state.suggestions };
  delete suggestions[thread.id];
  return { suggestions };
}
