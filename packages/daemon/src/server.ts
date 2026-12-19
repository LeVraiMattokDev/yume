import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  CloseCodes,
  PROTOCOL_VERSION,
  rpcParamSchemas,
  type ClientFrame,
  type DaemonEvent,
  type DaemonInfo,
  type RpcMethod,
  type RpcResults,
  type ServerFrame,
} from "@yume/protocol";
import type { DaemonConfig } from "./config.ts";
import type { McpManager } from "./mcp/manager.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { Store } from "./store.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";

export interface ServerDeps {
  config: DaemonConfig;
  info: DaemonInfo;
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  mcp: McpManager;
  bus: EventBus;
}

type Handlers = {
  [M in RpcMethod]: (params: ReturnType<(typeof rpcParamSchemas)[M]["parse"]>, session: Session) => Promise<RpcResults[M]> | RpcResults[M];
};

interface Session {
  ws: WebSocket;
  authed: boolean;
  subscriptions: Set<string>;
}

const AUTH_TIMEOUT_MS = 5000;

export function startServer(deps: ServerDeps): Promise<Server> {
  const { config, store, providers, turns, mcp, bus, info } = deps;

  const handlers: Handlers = {
    "daemon.info": () => info,
    "providers.list": () => providers.list(),
    "projects.list": () => store.listProjects(),
    "projects.create": (p) => {
      const project = store.createProject(p);
      bus.publish({ type: "project.updated", project });
      return project;
    },
    "projects.delete": (p) => {
      for (const t of store.listThreads(p.projectId)) turns.interrupt(t.id);
      store.deleteProject(p.projectId);
      bus.publish({ type: "project.deleted", projectId: p.projectId });
      return { ok: true };
    },
    "threads.list": (p) => store.listThreads(p.projectId),
    "threads.create": (p) => {
      if (!store.getProject(p.projectId)) throw new RpcError("not_found", "Projet introuvable");
      if (!providers.get(p.providerId)) throw new RpcError("bad_request", `Provider inconnu : ${p.providerId}`);
      const thread = store.createThread({ projectId: p.projectId, providerId: p.providerId, model: p.model ?? null, title: p.title });
      bus.publish({ type: "thread.updated", thread });
      return thread;
    },
    "threads.update": (p) => {
      const existing = store.getThread(p.threadId);
      if (!existing) throw new RpcError("not_found", "Thread introuvable");
      const providerChanged = p.providerId !== undefined && p.providerId !== existing.providerId;
      if (providerChanged && turns.isRunning(p.threadId)) throw new RpcError("conflict", "Tour en cours");
      const thread = store.updateThread(p.threadId, {
        ...(p.title !== undefined ? { title: p.title } : {}),
        ...(p.providerId !== undefined ? { providerId: p.providerId } : {}),
        ...(p.model !== undefined ? { model: p.model } : {}),
        // Changer de provider démarre une nouvelle session côté CLI.
        ...(providerChanged ? { providerSessionId: null } : {}),
      });
      bus.publish({ type: "thread.updated", thread });
      return thread;
    },
    "threads.delete": (p) => {
      const thread = store.getThread(p.threadId);
      if (!thread) throw new RpcError("not_found", "Thread introuvable");
      turns.interrupt(p.threadId);
      store.deleteThread(p.threadId);
      bus.publish({ type: "thread.deleted", threadId: p.threadId, projectId: thread.projectId });
      return { ok: true };
    },
    "threads.messages": (p) => store.listMessages(p.threadId),
    "threads.subscribe": (p, s) => {
      s.subscriptions.add(p.threadId);
      return { ok: true };
    },
    "threads.unsubscribe": (p, s) => {
      s.subscriptions.delete(p.threadId);
      return { ok: true };
    },
    "threads.send": (p) => turns.send(p.threadId, p.text),
    "threads.interrupt": (p) => ({ ok: turns.interrupt(p.threadId) }),
    "mcp.list": () => mcp.list(),
    "mcp.add": (p) => mcp.add({ name: p.name, transport: p.transport, enabled: p.enabled }),
    "mcp.remove": async (p) => {
      await mcp.remove(p.serverId);
      return { ok: true };
    },
    "mcp.connect": (p) => mcp.connect(p.serverId),
    "mcp.tools": (p) => mcp.tools(p.serverId),
    "mcp.callTool": (p) => mcp.callTool(p.serverId, p.name, p.arguments),
  };

  const sessions = new Set<Session>();

  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "yume-daemon", version: info.version, protocol: PROTOCOL_VERSION }));
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

  http.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws" || !originAllowed(req, config)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req));
  });

  function onConnection(ws: WebSocket, req: IncomingMessage) {
    const session: Session = { ws, authed: false, subscriptions: new Set() };
    sessions.add(session);

    // Clients non-navigateur (app Tauri côté Rust, CLI) : en-tête Authorization accepté.
    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (bearer && tokenMatches(bearer, config.token)) authenticate(session);

    const timer = setTimeout(() => {
      if (!session.authed) ws.close(CloseCodes.authTimeout, "auth timeout");
    }, AUTH_TIMEOUT_MS);

    ws.on("message", async (raw) => {
      let frame: ClientFrame;
      try {
        frame = JSON.parse(String(raw)) as ClientFrame;
      } catch {
        return;
      }
      if (!session.authed) {
        if (frame.t !== "auth") return ws.close(CloseCodes.unauthorized, "auth required");
        if (frame.protocol !== PROTOCOL_VERSION) return ws.close(CloseCodes.protocolMismatch, "protocol mismatch");
        if (!tokenMatches(frame.token, config.token)) {
          setTimeout(() => ws.close(CloseCodes.unauthorized, "bad token"), 400);
          return;
        }
        clearTimeout(timer);
        authenticate(session);
        return;
      }
      if (frame.t === "req") await handleRequest(session, frame.id, frame.method, frame.params);
    });

    ws.on("close", () => {
      clearTimeout(timer);
      sessions.delete(session);
    });
  }

  function authenticate(session: Session) {
    session.authed = true;
    send(session.ws, { t: "hello", daemon: info, protocol: PROTOCOL_VERSION });
  }

  async function handleRequest(session: Session, id: number, method: string, params: unknown) {
    const schema = rpcParamSchemas[method as RpcMethod];
    if (!schema) {
      send(session.ws, { t: "res", id, ok: false, error: { code: "bad_request", message: `Méthode inconnue : ${method}` } });
      return;
    }
    const parsed = schema.safeParse(params ?? {});
    if (!parsed.success) {
      send(session.ws, { t: "res", id, ok: false, error: { code: "bad_request", message: parsed.error.message } });
      return;
    }
    try {
      const handler = handlers[method as RpcMethod] as (p: unknown, s: Session) => unknown;
      const result = await handler(parsed.data, session);
      send(session.ws, { t: "res", id, ok: true, result });
    } catch (err) {
      const code = err instanceof RpcError ? err.code : "internal";
      const message = err instanceof Error ? err.message : String(err);
      if (code === "internal") console.error(`[rpc] ${method}`, err);
      send(session.ws, { t: "res", id, ok: false, error: { code, message } });
    }
  }

  bus.on("event", (event) => {
    const threadId = threadScope(event);
    for (const s of sessions) {
      if (!s.authed) continue;
      if (threadId && !s.subscriptions.has(threadId)) continue;
      send(s.ws, { t: "evt", event });
    }
  });

  return new Promise((resolve, reject) => {
    http.once("error", reject);
    http.listen(config.port, config.host, () => resolve(http));
  });
}

/** Les événements de flux (deltas, terminal) ne partent qu'aux clients abonnés au thread. */
function threadScope(event: DaemonEvent): string | null {
  switch (event.type) {
    case "message.created":
      return event.message.threadId;
    case "message.delta":
    case "message.part":
    case "message.completed":
    case "turn.started":
    case "turn.completed":
    case "turn.failed":
    case "terminal.output":
      return event.threadId;
    default:
      return null;
  }
}

function send(ws: WebSocket, frame: ServerFrame) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function originAllowed(req: IncomingMessage, config: DaemonConfig): boolean {
  const origin = req.headers.origin;
  // Pas d'Origin : client natif (Tauri côté Rust, CLI, mobile). Le jeton reste obligatoire.
  if (!origin) return true;
  if (config.allowedOrigins.includes(origin)) return true;
  // En local, toute page servie depuis la boucle locale (Vite sur un autre port, preview) est acceptée.
  try {
    const host = new URL(origin).hostname;
    return config.mode === "local" && (host === "localhost" || host === "127.0.0.1");
  } catch {
    return false;
  }
}
