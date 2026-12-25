import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import {
  CloseCodes,
  newNonce,
  PAIR_PATH,
  PROTOCOL_VERSION,
  proofOf,
  rpcParamSchemas,
  type ClientFrame,
  type DaemonEvent,
  type DaemonInfo,
  type RpcMethod,
  type RpcResults,
  type ServerFrame,
  type Thread,
} from "@yume/protocol";
import type { ArtifactService } from "./artifacts.ts";
import type { Looker } from "./design/look.ts";
import type { CompareService } from "./compare.ts";
import type { DaemonConfig } from "./config.ts";
import type { McpManager } from "./mcp/manager.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import { GitError, branchAhead, committedDiff, committedFiles, gitCommit, gitDiff, gitDiscard, gitDiscardAll, gitMerge, gitPullRequest, gitStatus, isGitRepo, openInEditor } from "./git.ts";
import { handleYumeMcpRequest } from "./mcp/yume-server.ts";
import type { Store } from "./store.ts";
import type { TerminalManager } from "./terminal.ts";
import { checkDir, type SettingsService } from "./settings.ts";
import type { ThreadService } from "./threads.ts";
import { probePage } from "./browser.ts";
import { listFolder, readPreview } from "./files.ts";
import { findFiles } from "./find-files.ts";
import { serveFrame } from "./frame.ts";
import { sessionFor } from "./handoff.ts";
import { searchMessages } from "./search.ts";
import type { T3ImportService } from "./t3/import.ts";
import type { UsageService } from "./usage.ts";
import { handlePair, Pairing } from "./pairing.ts";
import { readServeStatus, servedAddress } from "./tailscale.ts";
import { serveWeb } from "./web.ts";
import type { BakuService } from "./baku/service.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";

export interface ServerDeps {
  config: DaemonConfig;
  info: DaemonInfo;
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  threads: ThreadService;
  compare: CompareService;
  terminals: TerminalManager;
  mcp: McpManager;
  bus: EventBus;
  settings: SettingsService;
  usage: UsageService;
  bakus: BakuService;
  artifacts: ArtifactService;
  looker: Looker;
  t3: T3ImportService;
  /** How `tailscale serve` is read; tests give their own. */
  serveStatus?: typeof readServeStatus;
}

type Handlers = {
  [M in RpcMethod]: (params: ReturnType<(typeof rpcParamSchemas)[M]["parse"]>, session: Session) => Promise<RpcResults[M]> | RpcResults[M];
};

interface Session {
  ws: WebSocket;
  authed: boolean;
  /** What the client signs to come in, once the daemon has proved itself. */
  nonces?: string;
  subscriptions: Set<string>;
  /** Bakus whose screen this client looks at. */
  watching: Set<string>;
  /** Searches asked so far: only the last one goes on. */
  searches: number;
}

const AUTH_TIMEOUT_MS = 5000;
/** "Check again" gets its answer once every agent gave one, even the slowest. */
const CHECK_PATIENCE_MS = 70_000;
/** A client this far behind (slow network) skips pictures of a Baku's screen instead of piling them up. */
const MAX_BEHIND_BYTES = 1024 * 1024;

export function startServer(deps: ServerDeps): Promise<Server> {
  const { config, store, providers, turns, threads, compare, terminals, mcp, bus, info, settings, usage, bakus, artifacts, looker, t3, serveStatus = readServeStatus } = deps;
  const pairing = new Pairing();

  const requireThread = (threadId: string) => {
    const thread = store.getThread(threadId);
    if (!thread) throw new RpcError("not_found", "Thread not found");
    return thread;
  };
  /** A Baku and its conversation go together: `bakus.delete` and `bakus.clear` see to both. */
  const requireOwnThread = (threadId: string) => {
    const thread = requireThread(threadId);
    if (thread.bakuId) throw new RpcError("bad_request", "This is the conversation of a Baku");
    return thread;
  };
  const requireProject = (projectId: string) => {
    const project = store.getProject(projectId);
    if (!project) throw new RpcError("not_found", "Project not found");
    return project;
  };

  /** The folder of a thread, or the one a new thread would start in. */
  const rootOf = (p: { threadId?: string; projectId?: string }) =>
    p.threadId ? requireThread(p.threadId).cwd : p.projectId ? requireProject(p.projectId).path : settings.scratchDir();

  const worktreeOf = (thread: Thread) => {
    if (!thread.worktree) throw new RpcError("bad_request", "This thread works in the project folder, not in a worktree.");
    return { worktree: thread.worktree, project: requireProject(thread.projectId) };
  };
  /** Git actions: their refusals reach the user as plain messages, then the Changes panel refreshes. */
  const gitAction = async <T,>(threadId: string, run: (thread: Thread) => Promise<T>, changes = true): Promise<T> => {
    const thread = requireThread(threadId);
    try {
      return await run(thread);
    } catch (err) {
      if (err instanceof GitError) throw new RpcError("bad_request", err.message);
      throw err;
    } finally {
      if (changes) bus.publish({ type: "git.changed", threadId });
    }
  };

  const handlers: Handlers = {
    "daemon.info": () => info,
    "providers.list": ({ refresh }) => {
      if (refresh) providers.invalidate();
      return providers.list(refresh ? CHECK_PATIENCE_MS : undefined);
    },
    "projects.list": () => store.listProjects(),
    "projects.create": (p) => {
      const path = checkDir(p.path);
      const project = store.projectAt(path) ?? store.createProject({ name: p.name, path });
      bus.publish({ type: "project.updated", project });
      return project;
    },
    "projects.update": (p) => {
      const existing = requireProject(p.projectId);
      turns.gate.assertOpen(p.projectId);
      if (existing.scratch) throw new RpcError("bad_request", "The built-in project cannot be renamed");
      const project = store.renameProject(p.projectId, p.name)!;
      bus.publish({ type: "project.updated", project });
      return project;
    },
    // Dereference only: the folder, its files and the thread worktrees stay on disk untouched.
    "projects.delete": async (p) => {
      await threads.removeProject(p.projectId);
      return { ok: true };
    },
    "projects.git": async (p) => ({ isRepo: await isGitRepo(requireProject(p.projectId).path) }),
    "threads.list": (p) => store.listThreads({ projectId: p.projectId, includeArchived: p.includeArchived }),
    "threads.create": (p) =>
      threads.create({
        projectId: p.projectId,
        providerId: p.providerId,
        model: p.model,
        title: p.title,
        mode: p.mode,
        effort: p.effort,
        workspace: p.workspace,
        parentThreadId: p.parentThreadId,
      }),
    "threads.update": async (p) => {
      const existing = requireThread(p.threadId);
      const providerChanged = p.providerId !== undefined && p.providerId !== existing.providerId;
      if (providerChanged && turns.isRunning(p.threadId)) throw new RpcError("conflict", "Turn in progress");
      if (p.providerId !== undefined && !providers.get(p.providerId)) throw new RpcError("bad_request", `Unknown provider: ${p.providerId}`);
      if (existing.bakuId) {
        // Its mode is not a choice: it is what keeps its agent to its own folder.
        if (p.archived !== undefined || p.mode !== undefined) requireOwnThread(p.threadId);
        if (p.providerId !== undefined) bakus.assertDrives(p.providerId);
      }
      if (p.archived === false) await threads.reopen(p.threadId);
      const thread = store.updateThread(p.threadId, {
        ...(p.title !== undefined ? { title: p.title } : {}),
        ...(p.providerId !== undefined ? { providerId: p.providerId } : {}),
        ...(p.model !== undefined ? { model: p.model } : {}),
        ...(p.mode !== undefined ? { mode: p.mode } : {}),
        ...(p.effort !== undefined ? { effort: p.effort } : {}),
        ...(p.archived ? { archivedAt: Date.now() } : {}),
        // Switching agent resumes that agent's own session in this thread, or starts a new one.
        ...(providerChanged ? { providerSessionId: sessionFor(existing, p.providerId!) } : {}),
        // Its settings are not activity: the thread keeps its place among the latest ones.
        updatedAt: existing.updatedAt,
      });
      bus.publish({ type: "thread.updated", thread });
      return thread;
    },
    "threads.settle": (p) => threads.settle(requireOwnThread(p.threadId).id, p.removeWorktree),
    "threads.delete": async (p) => {
      await threads.delete(requireOwnThread(p.threadId).id);
      return { ok: true };
    },
    "threads.messages": (p) => turns.messages(p.threadId),
    "threads.search": (p, s) => {
      const search = ++s.searches;
      return searchMessages(store, p.query, p.limit, () => s.searches !== search || s.ws.readyState !== s.ws.OPEN);
    },
    "threads.rewind": (p) => threads.rewind(p.threadId, p.messageId, p.restoreFiles),
    "threads.checkpoints": (p) => threads.checkpoints(requireThread(p.threadId).id),
    "threads.subscribe": (p, s) => {
      s.subscriptions.add(p.threadId);
      return { ok: true };
    },
    "threads.unsubscribe": (p, s) => {
      s.subscriptions.delete(p.threadId);
      return { ok: true };
    },
    "threads.send": async (p) => {
      await threads.bringBack(p.threadId);
      const again = p.filesOf ? threads.filesOf(p.threadId, p.filesOf) : [];
      const sent = turns.submit(p.threadId, p.text, [...again, ...(p.attachments ?? [])], p.delivery ?? "now", { design: p.design, answerTo: p.answerTo });
      const { bakuId } = requireThread(p.threadId);
      // Also for a message that waits its turn: the Baku may be waiting for its mouse.
      if (bakuId) bakus.handBack(bakuId);
      return sent;
    },
    "threads.queue": (p) => turns.queue(requireThread(p.threadId).id),
    "threads.dequeue": (p) => {
      const attachments = p.files ? turns.queuedFiles(p.threadId, p.queueId) : undefined;
      return { ok: turns.dequeue(p.threadId, p.queueId), attachments };
    },
    "threads.promote": (p) => ({ ok: turns.promote(p.threadId, p.queueId) }),
    "approvals.list": (p) => turns.listApprovals(p.threadId),
    "threads.interrupt": (p) => ({ ok: turns.interrupt(p.threadId) }),
    "threads.compact": async (p) => ({ outcome: await turns.compact(p.threadId) }),
    "approvals.respond": (p) => ({ ok: turns.respondApproval(p.threadId, p.requestId, p.decision, p.remember) }),
    "threads.usage": (p) => turns.threadUsage(requireThread(p.threadId).id),
    "threads.failure": (p) => ({ error: turns.lastFailure(requireThread(p.threadId)) }),
    "git.status": (p) => gitStatus(requireThread(p.threadId).cwd),
    "git.diff": (p) => {
      const thread = requireThread(p.threadId);
      if (!p.committed) return gitDiff(thread.cwd, p.path, { oldPath: p.oldPath, images: p.images });
      const { worktree, project } = worktreeOf(thread);
      return committedDiff(project.path, worktree, p.path, { oldPath: p.oldPath, images: p.images });
    },
    "git.discard": (p) => gitAction(p.threadId, async (thread) => {
      await gitDiscard(thread.cwd, p.path);
      return { ok: true } as const;
    }),
    "git.discardAll": (p) =>
      gitAction(p.threadId, async (thread) => {
        // Only a worktree is the thread's own: the project folder may hold the user's work.
        if (!thread.worktree) throw new RpcError("bad_request", "Only a worktree thread can drop all its changes.");
        if (turns.isRunning(thread.id)) throw new RpcError("conflict", "Stop the agent first.");
        await gitDiscardAll(thread.worktree.path);
        return { ok: true } as const;
      }),
    "git.commit": (p) => gitAction(p.threadId, (thread) => gitCommit(thread.cwd, p.message, p.paths)),
    "git.branch": async (p) => {
      // Read only: no git.changed (the panel reads it again on each status).
      const { worktree, project } = worktreeOf(requireThread(p.threadId));
      const ahead = await branchAhead(project.path, worktree);
      return { ahead, base: worktree.baseRef, branch: worktree.branch, files: ahead ? await committedFiles(project.path, worktree) : [] };
    },
    "git.merge": (p) =>
      gitAction(p.threadId, (thread) => {
        const { worktree, project } = worktreeOf(thread);
        if (turns.isRunning(thread.id)) throw new RpcError("conflict", "Stop the agent first.");
        return turns.gate.run(project.id, () => gitMerge(project.path, worktree));
      }),
    "git.pullRequest": (p) => gitAction(p.threadId, (thread) => gitPullRequest(worktreeOf(thread).worktree)),
    "files.open": (p) => {
      if (config.mode !== "local") throw new RpcError("bad_request", "Files open on the computer running Yume only.");
      return gitAction(
        p.threadId,
        async (thread) => {
          await openInEditor(thread.cwd, p.path, p.line);
          return { ok: true } as const;
        },
        false,
      );
    },
    "files.list": (p) => listFolder(rootOf(p), p.path),
    "files.find": (p) => findFiles(rootOf(p), p.query),
    "files.read": (p) => readPreview(requireThread(p.threadId).cwd, p.path),
    // Rooted at the thread's own attachments folder: a name cannot reach another thread or anything else.
    "attachments.read": (p) => readPreview(join(config.dataDir, "attachments", requireThread(p.threadId).id), p.file),
    "browser.probe": (p) => probePage(p.url, { policy: config.mode }),
    "compare.list": () => compare.list(),
    "compare.start": (p) => compare.start(p),
    "compare.rename": (p) => compare.rename(p.comparisonId, p.title),
    "compare.changes": (p) => compare.changes(p.comparisonId),
    "compare.diff": (p) => compare.diff(p.comparisonId, p.threadId, p.path, { oldPath: p.oldPath, images: p.images }),
    "compare.keep": (p) => gitAction(p.threadId, () => compare.keep(p.comparisonId, p.threadId, p.message)),
    "compare.settle": async (p) => ({ left: await compare.settle(p.comparisonId, p.threadIds, p.removeWorktrees) }),
    "terminal.open": (p) => {
      const thread = requireThread(p.threadId);
      // No terminal left open on a project being removed.
      return turns.gate.run(thread.projectId, async () => {
        try {
          return await terminals.open(thread.id, thread.cwd, p.cols, p.rows);
        } catch (err) {
          throw new RpcError("bad_request", err instanceof Error ? err.message : String(err));
        }
      });
    },
    "terminal.input": (p) => {
      try {
        terminals.write(p.terminalId, p.data);
      } catch (err) {
        throw new RpcError("not_found", err instanceof Error ? err.message : String(err));
      }
      return { ok: true };
    },
    "terminal.resize": (p) => {
      terminals.resize(p.terminalId, p.cols, p.rows);
      return { ok: true };
    },
    "terminal.close": (p) => {
      terminals.close(p.terminalId);
      return { ok: true };
    },
    "pairing.start": async () => {
      // The port in use, which is not the one asked for when that was 0.
      const { port } = http.address() as AddressInfo;
      const status = await serveStatus();
      const address = status ? servedAddress(status, port) : { url: null, problem: "no-tailscale" as const };
      return { ...pairing.start(), ...address, port };
    },
    "settings.get": () => settings.get(),
    "settings.update": (p) => {
      const next = settings.update(p);
      // The scratch project follows its folder.
      if (p.scratchDir !== undefined && store.getScratchProject()) threads.scratchProject();
      return next;
    },
    "t3.status": () => t3.status(),
    "t3.import": () => t3.import(),
    "usage.list": (p) => usage.list(p),
    "usage.report": (p) => usage.report(p.period, p.timeZone),
    "usage.models": (p) => usage.totals(p.period),
    "mcp.list": () => mcp.list(),
    "mcp.add": (p) => mcp.add({ name: p.name, transport: p.transport, enabled: p.enabled }),
    "mcp.update": (p) => mcp.update(p.serverId, { enabled: p.enabled, name: p.name, transport: p.transport }),
    "mcp.remove": async (p) => {
      await mcp.remove(p.serverId);
      return { ok: true };
    },
    "mcp.connect": (p) => mcp.connect(p.serverId),
    "mcp.tools": (p) => mcp.tools(p.serverId),
    "mcp.callTool": (p) => mcp.callTool(p.serverId, p.name, p.arguments),
    "artifacts.list": (p) => artifacts.list(p.threadId),
    "artifacts.get": (p) => ({ artifact: artifacts.get(p.artifactId), version: artifacts.read(p.artifactId, p.version) }),
    "artifacts.versions": (p) => artifacts.versions(p.artifactId),
    "artifacts.rename": (p) => artifacts.rename(p.artifactId, p.title),
    "artifacts.restore": (p) => artifacts.restore(p.artifactId, p.version),
    "artifacts.delete": (p) => {
      artifacts.delete(p.artifactId);
      return { ok: true };
    },
    "bakus.list": () => bakus.list(),
    "bakus.create": (p) => bakus.create(p),
    "bakus.update": ({ bakuId, ...patch }) => bakus.update(bakuId, patch),
    "bakus.delete": async (p) => {
      await bakus.delete(p.bakuId);
      return { ok: true };
    },
    "bakus.clear": async (p) => {
      await bakus.clear(p.bakuId);
      return { ok: true };
    },
    "bakus.shot": (p) => ({ image: bakus.shot(p.bakuId) }),
    "bakus.watch": (p, s) => {
      if (p.on === s.watching.has(p.bakuId)) return bakus.state(p.bakuId);
      if (p.on) s.watching.add(p.bakuId);
      else s.watching.delete(p.bakuId);
      return bakus.watch(p.bakuId, p.on);
    },
    "bakus.hold": (p) => bakus.hold(p.bakuId, p.holder),
    "bakus.input": async (p) => {
      await bakus.input(p.bakuId, p.input);
      return { ok: true };
    },
    "bakus.go": async (p) => {
      await bakus.go(p.bakuId, p.to);
      return { ok: true };
    },
    "bakus.tab": async (p) => {
      await bakus.tab(p.bakuId, p.tabId, p.action);
      return { ok: true };
    },
    "bakus.dialog": async (p) => {
      await bakus.dialog(p.bakuId, p.accept, p.text);
      return { ok: true };
    },
    "bakus.sleep": async (p) => {
      await bakus.rest(p.bakuId);
      return { ok: true };
    },
    "bakus.signIn": (p) => bakus.signIn(p.bakuId, p.open, p.url),
    "bakus.forgetSites": async (p) => {
      await bakus.forgetSites(p.bakuId);
      return { ok: true };
    },
    "bakus.allowed": (p) => bakus.allowed(p.bakuId),
    "bakus.disallow": ({ bakuId, ...scope }) => bakus.disallow(bakuId, scope),
    "bakus.notes": (p) => bakus.notes(p.bakuId),
    "bakus.saveNote": (p) => bakus.saveNote(p.bakuId, p.text, p.noteId),
    "bakus.deleteNote": (p) => {
      bakus.deleteNote(p.bakuId, p.noteId);
      return { ok: true };
    },
    "bakus.routines": (p) => bakus.routines(p.bakuId),
    "bakus.saveRoutine": ({ bakuId, routineId, ...routine }) => bakus.saveRoutine(bakuId, routine, routineId),
    "bakus.deleteRoutine": (p) => {
      bakus.deleteRoutine(p.bakuId, p.routineId);
      return { ok: true };
    },
    "bakus.runRoutine": async (p) => {
      await bakus.runRoutine(p.bakuId, p.routineId);
      return { ok: true };
    },
  };

  const sessions = new Set<Session>();

  const http = createServer((req, res) => {
    const path = pathOf(req);
    if (path === null) {
      res.writeHead(400).end();
      return;
    }
    if (path === "/health") {
      const health = { name: "yume-daemon", version: info.version, protocol: PROTOCOL_VERSION };
      const nonce = /[?&]nonce=(\w{1,128})$/.exec(req.url!)?.[1];
      void Promise.resolve(nonce && proofOf(config.token, `health:${nonce}`)).then((proof) => {
        res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(JSON.stringify(proof ? { ...health, proof } : health));
      });
      return;
    }
    if (serveFrame(path, res)) return;
    if (path === PAIR_PATH) {
      if (overFunnel(req) || (req.headers.origin && !originAllowed(req, config))) res.writeHead(403).end();
      else handlePair(req, res, pairing, config.token);
      return;
    }
    if (path === "/mcp") {
      // Yume's MCP server: same token as the WebSocket, as a Bearer. No access from third-party web pages.
      const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
      if (!tokenMatches(bearer, config.token)) {
        res.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" }).end('{"error":"unauthorized"}');
        return;
      }
      if (req.headers.origin && !originAllowed(req, config)) {
        res.writeHead(403).end();
        return;
      }
      handleYumeMcpRequest({ store, providers, turns, threads, bus, bakus, artifacts, looker, dataDir: config.dataDir, version: info.version }, req, res).catch((err: unknown) => {
        console.error("[mcp] /mcp request", err);
        if (!res.headersSent) res.writeHead(500).end();
      });
      return;
    }
    // The app, for the tailnet and this computer: never through Funnel.
    if (config.webDir && (req.method === "GET" || req.method === "HEAD") && !overFunnel(req) && serveWeb(config.webDir, path, req, res)) return;
    res.writeHead(404).end();
  });

  // Attachments travel as base64 in `threads.send`: up to 10 files of 10 MB.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 144 * 1024 * 1024 });

  http.on("upgrade", (req, socket, head) => {
    if (pathOf(req) !== "/ws" || !originAllowed(req, config)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req));
  });

  function onConnection(ws: WebSocket, req: IncomingMessage) {
    const session: Session = { ws, authed: false, subscriptions: new Set(), watching: new Set(), searches: 0 };
    sessions.add(session);

    // Non-browser clients (Tauri app on the Rust side, CLI): Authorization header accepted.
    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (bearer && tokenMatches(bearer, config.token)) authenticate(session);

    const timer = setTimeout(() => {
      if (!session.authed) ws.close(CloseCodes.authTimeout, "auth timeout");
    }, AUTH_TIMEOUT_MS);

    const onFrame = async (frame: ClientFrame) => {
      if (!session.authed) {
        if (frame.t === "challenge" && !session.nonces && typeof frame.nonce === "string") {
          const nonce = newNonce();
          session.nonces = `${frame.nonce}:${nonce}`;
          return send(ws, { t: "proof", proof: await proofOf(config.token, `daemon:${frame.nonce}`), nonce });
        }
        if (frame.t !== "auth") return ws.close(CloseCodes.unauthorized, "auth required");
        if (frame.protocol !== PROTOCOL_VERSION) return ws.close(CloseCodes.protocolMismatch, "protocol mismatch");
        const proven = session.nonces ? tokenMatches(String(frame.proof), await proofOf(config.token, `client:${session.nonces}`)) : false;
        if (!proven && (typeof frame.token !== "string" || !tokenMatches(frame.token, config.token))) {
          setTimeout(() => ws.close(CloseCodes.unauthorized, "bad token"), 400);
          return;
        }
        clearTimeout(timer);
        authenticate(session);
        return;
      }
      if (frame.t === "req") await handleRequest(session, frame.id, frame.method, frame.params);
    };

    ws.on("message", (raw) => {
      let frame: ClientFrame | null;
      try {
        frame = JSON.parse(String(raw)) as ClientFrame | null;
      } catch {
        return;
      }
      if (typeof frame !== "object" || frame === null) return ws.close(CloseCodes.unauthorized, "bad frame");
      onFrame(frame).catch((err: unknown) => {
        console.error("[ws]", err);
        ws.close(1011, "internal error");
      });
    });

    // A frame too large or malformed: ws closes that connection, the daemon goes on.
    ws.on("error", (err) => console.error(`[ws] ${err.message}`));

    ws.on("close", () => {
      clearTimeout(timer);
      sessions.delete(session);
      for (const bakuId of session.watching) void bakus.watch(bakuId, false).catch((err: unknown) => console.error("[baku]", err));
    });
  }

  function authenticate(session: Session) {
    session.authed = true;
    send(session.ws, { t: "hello", daemon: info, protocol: PROTOCOL_VERSION });
  }

  async function handleRequest(session: Session, id: number, method: string, params: unknown) {
    const schema = rpcParamSchemas[method as RpcMethod];
    if (!schema) {
      send(session.ws, { t: "res", id, ok: false, error: { code: "bad_request", message: `Unknown method: ${method}` } });
      return;
    }
    const parsed = schema.safeParse(params ?? {});
    if (!parsed.success) {
      const message = parsed.error.issues.map((i) => [...i.path, i.message].join(": ")).join(", ");
      send(session.ws, { t: "res", id, ok: false, error: { code: "bad_request", message } });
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
      if (event.type === "baku.frame" || event.type === "baku.pointer") {
        if (!s.watching.has(event.bakuId)) continue;
        if (event.type === "baku.frame" && s.ws.bufferedAmount > MAX_BEHIND_BYTES) continue;
      }
      send(s.ws, { t: "evt", event });
    }
  });

  return new Promise((resolve, reject) => {
    http.once("error", reject);
    http.listen(config.port, config.host, () => resolve(http));
  });
}

/** Stream events (deltas, terminal) only go to clients subscribed to the thread. */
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
    case "terminal.data":
    case "terminal.exit":
    case "git.changed":
    case "messages.removed":
      return event.threadId;
    default:
      return null;
  }
}

function send(ws: WebSocket, frame: ServerFrame) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
}

/** Path of a request; null when its address cannot be read ("//"). */
function pathOf(req: IncomingMessage): string | null {
  try {
    return new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    return null;
  }
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function originAllowed(req: IncomingMessage, config: DaemonConfig): boolean {
  const origin = req.headers.origin;
  // No Origin: native client (Tauri on the Rust side, CLI, mobile). The token is still required.
  if (!origin) return true;
  if (config.allowedOrigins.includes(origin)) return true;
  try {
    const { protocol, hostname, host } = new URL(origin);
    // The app this daemon serves, behind `tailscale serve`, which keeps the Host of the request.
    if (protocol === "https:" && hostname.endsWith(".ts.net") && host === req.headers.host && !overFunnel(req)) return true;
    // Locally, any page served from loopback (Vite on another port, preview) is accepted.
    return config.mode === "local" && (hostname === "localhost" || hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** A request from the public internet, through `tailscale funnel`, which marks them and drops such a header sent by a client. */
function overFunnel(req: IncomingMessage): boolean {
  return req.headers["tailscale-funnel-request"] !== undefined;
}
