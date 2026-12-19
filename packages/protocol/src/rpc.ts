import { z } from "zod";
import type {
  DaemonInfo,
  McpServerInfo,
  McpToolInfo,
  Message,
  Project,
  ProviderInfo,
  Thread,
} from "./entities.ts";
import type { DaemonEvent } from "./events.ts";

export const PROTOCOL_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Schémas des paramètres (validés côté daemon)                        */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(128);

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
  "threads.list": z.object({ projectId: id.optional() }),
  "threads.create": z.object({
    projectId: id,
    providerId: z.string().min(1),
    model: z.string().nullable().optional(),
    title: z.string().max(200).optional(),
  }),
  "threads.update": z.object({
    threadId: id,
    title: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
  }),
  "threads.delete": z.object({ threadId: id }),
  "threads.messages": z.object({ threadId: id }),
  "threads.subscribe": z.object({ threadId: id }),
  "threads.unsubscribe": z.object({ threadId: id }),
  "threads.send": z.object({ threadId: id, text: z.string().min(1).max(200_000) }),
  "threads.interrupt": z.object({ threadId: id }),
  "mcp.list": z.object({}),
  "mcp.add": z.object({ name: z.string().min(1).max(80), transport: mcpTransport, enabled: z.boolean().default(true) }),
  "mcp.remove": z.object({ serverId: id }),
  "mcp.connect": z.object({ serverId: id }),
  "mcp.tools": z.object({ serverId: id.optional() }),
  "mcp.callTool": z.object({ serverId: id, name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).optional() }),
} as const;

export type RpcMethod = keyof typeof rpcParamSchemas;
export type RpcParams<M extends RpcMethod> = z.input<(typeof rpcParamSchemas)[M]>;

export interface RpcResults {
  "daemon.info": DaemonInfo;
  "providers.list": ProviderInfo[];
  "projects.list": Project[];
  "projects.create": Project;
  "projects.delete": { ok: true };
  "threads.list": Thread[];
  "threads.create": Thread;
  "threads.update": Thread;
  "threads.delete": { ok: true };
  "threads.messages": Message[];
  "threads.subscribe": { ok: true };
  "threads.unsubscribe": { ok: true };
  "threads.send": { turnId: string; messageId: string };
  "threads.interrupt": { ok: boolean };
  "mcp.list": McpServerInfo[];
  "mcp.add": McpServerInfo;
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
