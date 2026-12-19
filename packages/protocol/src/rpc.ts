import { z } from "zod";
import type {
  PendingApproval,
  QueuedMessage,
  DaemonInfo,
  GitDiff,
  GitStatus,
  McpServerInfo,
  McpToolInfo,
  Message,
  Project,
  ProviderInfo,
  TerminalSession,
  Thread,
} from "./entities.ts";
import type { DaemonEvent } from "./events.ts";

export const PROTOCOL_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Schémas des paramètres (validés côté daemon)                        */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(128);
const mode = z.enum(["approval-required", "auto-accept-edits", "full-access"]);

/** Pièce jointe envoyée avec un message (10 Mo max par fichier). */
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
  "projects.delete": z.object({ projectId: id }),
  "threads.list": z.object({ projectId: id.optional(), includeArchived: z.boolean().optional() }),
  "threads.create": z.object({
    projectId: id,
    providerId: z.string().min(1),
    model: z.string().nullable().optional(),
    title: z.string().max(200).optional(),
    mode: mode.optional(),
    /** "root" : racine du projet. "worktree" : worktree git isolé avec sa branche. */
    workspace: z.enum(["root", "worktree"]).optional(),
    parentThreadId: id.optional(),
  }),
  "threads.update": z.object({
    threadId: id,
    title: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
    mode: mode.optional(),
    archived: z.boolean().optional(),
  }),
  /** Clôture : archive le thread et, si demandé, supprime son worktree (la branche est conservée). */
  "threads.settle": z.object({ threadId: id, removeWorktree: z.boolean().default(false) }),
  "threads.delete": z.object({ threadId: id }),
  "threads.messages": z.object({ threadId: id }),
  "threads.subscribe": z.object({ threadId: id }),
  "threads.unsubscribe": z.object({ threadId: id }),
  "threads.send": z.object({
    threadId: id,
    text: z.string().max(200_000),
    attachments: z.array(attachmentInput).max(10).optional(),
    /**
     * Si un tour est déjà en cours : "auto" et "queue" mettent le message en file (envoyé à la fin du tour),
     * "steer" interrompt le tour et repart aussitôt avec ce message, "now" refuse.
     */
    delivery: sendDelivery.optional(),
  }),
  "threads.queue": z.object({ threadId: id }),
  "threads.dequeue": z.object({ threadId: id, queueId: id }),
  "threads.promote": z.object({ threadId: id, queueId: id }),
  "threads.interrupt": z.object({ threadId: id }),
  "approvals.respond": z.object({ threadId: id, requestId: id, decision: z.enum(["allow", "deny"]) }),
  "approvals.list": z.object({ threadId: id.optional() }),
  "git.status": z.object({ threadId: id }),
  "git.diff": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  "terminal.open": z.object({ threadId: id, cols: z.number().int().min(10).max(1000), rows: z.number().int().min(4).max(500) }),
  "terminal.input": z.object({ terminalId: id, data: z.string().max(1_000_000) }),
  "terminal.resize": z.object({ terminalId: id, cols: z.number().int().min(10).max(1000), rows: z.number().int().min(4).max(500) }),
  "terminal.close": z.object({ terminalId: id }),
  "mcp.list": z.object({}),
  "mcp.add": z.object({ name: z.string().min(1).max(80), transport: mcpTransport, enabled: z.boolean().default(true) }),
  "mcp.update": z.object({ serverId: id, enabled: z.boolean().optional(), name: z.string().min(1).max(80).optional() }),
  "mcp.remove": z.object({ serverId: id }),
  "mcp.connect": z.object({ serverId: id }),
  "mcp.tools": z.object({ serverId: id.optional() }),
  "mcp.callTool": z.object({ serverId: id, name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).optional() }),
} as const;

export type RpcMethod = keyof typeof rpcParamSchemas;
export type RpcParams<M extends RpcMethod> = z.input<(typeof rpcParamSchemas)[M]>;

/** Résultat d'un envoi : tour lancé tout de suite, ou message mis en file d'attente. */
export type SendResult =
  | { status: "started"; turnId: string; messageId: string }
  | { status: "queued"; queueId: string; position: number };

export interface RpcResults {
  "daemon.info": DaemonInfo;
  "providers.list": ProviderInfo[];
  "projects.list": Project[];
  "projects.create": Project;
  "projects.delete": { ok: true };
  "threads.list": Thread[];
  "threads.create": Thread;
  "threads.update": Thread;
  "threads.settle": Thread;
  "threads.delete": { ok: true };
  "threads.messages": Message[];
  "threads.subscribe": { ok: true };
  "threads.unsubscribe": { ok: true };
  "threads.send": SendResult;
  "threads.queue": QueuedMessage[];
  "threads.dequeue": { ok: boolean };
  "threads.promote": { ok: boolean };
  "threads.interrupt": { ok: boolean };
  "approvals.respond": { ok: boolean };
  "approvals.list": PendingApproval[];
  "git.status": GitStatus;
  "git.diff": GitDiff;
  "terminal.open": TerminalSession;
  "terminal.input": { ok: true };
  "terminal.resize": { ok: true };
  "terminal.close": { ok: true };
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

/** Première trame obligatoire du client : le jeton du daemon. */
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

/** Codes de fermeture WebSocket spécifiques à Yume. */
export const CloseCodes = {
  unauthorized: 4401,
  authTimeout: 4408,
  protocolMismatch: 4426,
} as const;
