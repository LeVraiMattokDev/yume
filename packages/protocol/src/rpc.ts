import { z } from "zod";
import type {
  PendingApproval,
  QueuedMessage,
  DaemonInfo,
  FileListing,
  FilePreview,
  GitDiff,
  GitStatus,
  McpServerInfo,
  McpToolInfo,
  Message,
  PageProbe,
  Project,
  ProviderInfo,
  ProviderUsage,
  Settings,
  TerminalSession,
  Thread,
  ThreadUsage,
  UsageReport,
} from "./entities.ts";
import type { DaemonEvent } from "./events.ts";

export const PROTOCOL_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Parameter schemas (validated by the daemon)                        */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(128);
const mode = z.enum(["approval-required", "auto-accept-edits", "full-access"]);
/** Reasoning effort level ("high"); null: the agent's own setting. */
const effort = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).nullable();

/** Attachment sent with a message (10 MB max per file). */
export const SEND_DELIVERIES = ["auto", "now", "queue", "steer"] as const;
export type SendDelivery = (typeof SEND_DELIVERIES)[number];
const sendDelivery = z.enum(SEND_DELIVERIES);

export const attachmentInput = z.object({
  name: z.string().min(1).max(200),
  mime: z.string().min(1).max(120),
  dataBase64: z.string().max(14_000_000),
});

const mcpTransport = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    cwd: z.string().optional(),
  }),
  z.object({
    type: z.literal("http"),
    url: z.url(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
]);

export const rpcParamSchemas = {
  "daemon.info": z.object({}),
  "providers.list": z.object({}),
  "projects.list": z.object({}),
  "projects.create": z.object({ name: z.string().min(1).max(120), path: z.string().min(1) }),
  "projects.update": z.object({ projectId: id, name: z.string().trim().min(1).max(120) }),
  /** Removes the project from Yume only (database rows). Files and folders on disk are never touched. */
  "projects.delete": z.object({ projectId: id }),
  /** Whether the project folder is a git repository (a worktree needs one). */
  "projects.git": z.object({ projectId: id }),
  "threads.list": z.object({ projectId: id.optional(), includeArchived: z.boolean().optional() }),
  "threads.create": z.object({
    /** Omitted: thread without a project, in the `scratchDir` folder (home folder by default). */
    projectId: id.optional(),
    providerId: z.string().min(1),
    model: z.string().nullable().optional(),
    title: z.string().max(200).optional(),
    mode: mode.optional(),
    /** Omitted: the `defaultEffort` setting. */
    effort: effort.optional(),
    /** "root": project root. "worktree": isolated git worktree with its own branch. */
    workspace: z.enum(["root", "worktree"]).optional(),
    parentThreadId: id.optional(),
  }),
  "threads.update": z.object({
    threadId: id,
    title: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
    mode: mode.optional(),
    effort: effort.optional(),
    archived: z.boolean().optional(),
  }),
  /** Settle: archives the thread and, if requested, removes its worktree (the branch is kept). */
  "threads.settle": z.object({ threadId: id, removeWorktree: z.boolean().default(false) }),
  "threads.delete": z.object({ threadId: id }),
  "threads.messages": z.object({ threadId: id }),
  /** Removes a user message and everything after it; `restoreFiles` puts the worktree back as it was before that turn. */
  "threads.rewind": z.object({ threadId: id, messageId: id, restoreFiles: z.boolean() }),
  /** Turns of the thread whose files can be restored (worktree threads). */
  "threads.checkpoints": z.object({ threadId: id }),
  "threads.subscribe": z.object({ threadId: id }),
  "threads.unsubscribe": z.object({ threadId: id }),
  "threads.send": z.object({
    threadId: id,
    text: z.string().max(200_000),
    attachments: z.array(attachmentInput).max(10).optional(),
    /**
     * If a turn is already running: "auto" and "queue" queue the message (sent when the turn ends),
     * "steer" interrupts the turn and restarts right away with this message, "now" rejects.
     */
    delivery: sendDelivery.optional(),
  }),
  "threads.queue": z.object({ threadId: id }),
  "threads.dequeue": z.object({ threadId: id, queueId: id }),
  "threads.promote": z.object({ threadId: id, queueId: id }),
  "threads.interrupt": z.object({ threadId: id }),
  /** Has the agent summarize its session to free its context window; answers once it is done. */
  "threads.compact": z.object({ threadId: id }),
  /** Tokens and cost of all the thread's finished turns. */
  "threads.usage": z.object({ threadId: id }),
  /** `remember` with "allow": later requests of the same tool on this thread are allowed without asking. */
  "approvals.respond": z.object({ threadId: id, requestId: id, decision: z.enum(["allow", "deny"]), remember: z.boolean().optional() }),
  "approvals.list": z.object({ threadId: id.optional() }),
  "git.status": z.object({ threadId: id }),
  "git.diff": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  /** Puts one file back as in HEAD (edits undone, new file deleted). Only inside the thread's folder. */
  "git.discard": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  /** Drops every uncommitted change of a worktree thread. Refused for threads in the project folder. */
  "git.discardAll": z.object({ threadId: id }),
  /** Commits `paths` (all changed files of the thread's folder when omitted). */
  "git.commit": z.object({ threadId: id, message: z.string().min(1).max(10_000), paths: z.array(z.string().min(1).max(4096)).max(5000).optional() }),
  /** Worktree thread: commits ahead of its base branch. */
  "git.branch": z.object({ threadId: id }),
  /** Worktree thread: merges its branch into the base branch, in the project folder. */
  "git.merge": z.object({ threadId: id }),
  /** Worktree thread: pushes its branch and opens a pull request (gh CLI, else the compare page). */
  "git.pullRequest": z.object({ threadId: id }),
  /** Opens a file of the thread in VS Code or the system's default app (daemon on this computer only). */
  "files.open": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  /** Folder of the thread ("" for its root); paths always relative, never outside it. */
  "files.list": z.object({ threadId: id, path: z.string().max(4096) }),
  "files.read": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  /** A file sent with a message of the thread, by its name in the thread's attachments folder (images come back as a data URL). */
  "attachments.read": z.object({ threadId: id, file: z.string().min(1).max(255) }),
  /** Reads a page's headers to tell whether it can be framed. http and https only. */
  "browser.probe": z.object({ url: z.string().url().max(4096) }),
  "terminal.open": z.object({ threadId: id, cols: z.number().int().min(10).max(1000), rows: z.number().int().min(4).max(500) }),
  "terminal.input": z.object({ terminalId: id, data: z.string().max(1_000_000) }),
  "terminal.resize": z.object({ terminalId: id, cols: z.number().int().min(10).max(1000), rows: z.number().int().min(4).max(500) }),
  "terminal.close": z.object({ terminalId: id }),
  "settings.get": z.object({}),
  "settings.update": z.object({
    enabledProviders: z.array(z.string().min(1).max(64)).max(32).nullable().optional(),
    defaultProviderId: z.string().min(1).max(64).nullable().optional(),
    defaultMode: mode.optional(),
    defaultEffort: effort.optional(),
    scratchDir: z.string().min(1).max(4096).nullable().optional(),
    shareContext: z.boolean().optional(),
    autoCompact: z.boolean().optional(),
    favoriteModels: z.array(z.object({ providerId: z.string().min(1).max(64), model: z.string().max(200) })).max(100).optional(),
  }),
  /** `refresh`: re-read the quotas now (free calls only, unless `providerId` asks for a paid check). */
  "usage.list": z.object({ refresh: z.boolean().optional(), providerId: z.string().min(1).max(64).optional() }),
  "usage.models": z.object({ period: z.enum(["7d", "30d", "all"]) }),
  "mcp.list": z.object({}),
  "mcp.add": z.object({ name: z.string().min(1).max(80), transport: mcpTransport, enabled: z.boolean().default(true) }),
  "mcp.update": z.object({ serverId: id, enabled: z.boolean().optional(), name: z.string().min(1).max(80).optional(), transport: mcpTransport.optional() }),
  "mcp.remove": z.object({ serverId: id }),
  "mcp.connect": z.object({ serverId: id }),
  "mcp.tools": z.object({ serverId: id.optional() }),
  "mcp.callTool": z.object({ serverId: id, name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).optional() }),
} as const;

export type RpcMethod = keyof typeof rpcParamSchemas;
export type RpcParams<M extends RpcMethod> = z.input<(typeof rpcParamSchemas)[M]>;

/** Result of a send: turn started right away, or message queued. */
export type SendResult =
  | { status: "started"; turnId: string; messageId: string }
  | { status: "queued"; queueId: string; position: number };

/** "nothing": too little said so far to be worth a summary. */
export type CompactOutcome = "done" | "nothing" | "cancelled";

export interface RpcResults {
  "daemon.info": DaemonInfo;
  "providers.list": ProviderInfo[];
  "projects.list": Project[];
  "projects.create": Project;
  "projects.update": Project;
  "projects.delete": { ok: true };
  "projects.git": { isRepo: boolean };
  "threads.list": Thread[];
  "threads.create": Thread;
  "threads.update": Thread;
  "threads.settle": Thread;
  "threads.delete": { ok: true };
  "threads.messages": Message[];
  /** `text`: the removed message, for the composer. */
  "threads.rewind": { text: string; restored: boolean };
  "threads.checkpoints": string[];
  "threads.subscribe": { ok: true };
  "threads.unsubscribe": { ok: true };
  "threads.send": SendResult;
  "threads.queue": QueuedMessage[];
  "threads.dequeue": { ok: boolean };
  "threads.promote": { ok: boolean };
  "threads.interrupt": { ok: boolean };
  "threads.compact": { outcome: CompactOutcome };
  "threads.usage": ThreadUsage;
  "approvals.respond": { ok: boolean };
  "approvals.list": PendingApproval[];
  "git.status": GitStatus;
  "git.diff": GitDiff;
  "git.discard": { ok: true };
  "git.discardAll": { ok: true };
  "git.commit": { commit: string; files: number };
  "git.branch": { ahead: number; base: string; branch: string };
  "git.merge": { base: string; commits: number };
  "git.pullRequest": { url: string; created: boolean };
  "files.open": { ok: true };
  "files.list": FileListing;
  "files.read": FilePreview;
  "attachments.read": FilePreview;
  "browser.probe": PageProbe;
  "terminal.open": TerminalSession;
  "terminal.input": { ok: true };
  "terminal.resize": { ok: true };
  "terminal.close": { ok: true };
  "settings.get": Settings;
  "settings.update": Settings;
  "usage.list": ProviderUsage[];
  "usage.models": UsageReport;
  "mcp.list": McpServerInfo[];
  "mcp.add": McpServerInfo;
  "mcp.update": McpServerInfo;
  "mcp.remove": { ok: true };
  "mcp.connect": McpServerInfo;
  "mcp.tools": McpToolInfo[];
  "mcp.callTool": { content: unknown; isError: boolean };
}

export type RpcResult<M extends RpcMethod> = RpcResults[M];

/* ------------------------------------------------------------------ */
/* Trames WebSocket                                                    */
/* ------------------------------------------------------------------ */

/** Mandatory first frame from the client: the daemon token. */
export interface AuthFrame {
  t: "auth";
  token: string;
  client: string;
  protocol: number;
}

export interface RequestFrame<M extends RpcMethod = RpcMethod> {
  t: "req";
  id: number;
  method: M;
  params: RpcParams<M>;
}

export type ClientFrame = AuthFrame | RequestFrame;

export interface HelloFrame {
  t: "hello";
  daemon: DaemonInfo;
  protocol: number;
}

export type RpcErrorCode = "bad_request" | "not_found" | "unauthorized" | "conflict" | "provider_error" | "internal";

export interface ResponseFrame {
  t: "res";
  id: number;
  ok: boolean;
  result?: unknown;
  error?: { code: RpcErrorCode; message: string };
}

export interface EventFrame {
  t: "evt";
  event: DaemonEvent;
}

export type ServerFrame = HelloFrame | ResponseFrame | EventFrame;

/** Yume-specific WebSocket close codes. */
export const CloseCodes = {
  unauthorized: 4401,
  authTimeout: 4408,
  protocolMismatch: 4426,
} as const;
