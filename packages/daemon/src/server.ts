import { grantsFor } from "./gateway.ts";
import { manageSkills } from "./skills.ts";
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { isAbsolute, join } from "node:path";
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
  type RemoteAddress,
  type ServerFrame,
  type Thread,
} from "@yume/protocol";
import type { ArtifactService } from "./artifacts.ts";
import type { Looker } from "./design/look.ts";
import type { CompareService } from "./compare.ts";
import type { DaemonConfig } from "./config.ts";
import type { DeviceService } from "./devices.ts";
import type { McpManager } from "./mcp/manager.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import { GitError, committedDiff, committedRootDiff, gitBranch, gitCommit, gitCommitDiff, gitCommitFiles, gitDiff, gitDiscard, gitDiscardAll, gitHistory, gitLog, gitMerge, gitOverview, gitPullRequest, gitRootBranch, gitStatus, isGitRepo, openFolderInEditor, openInEditor, revealFolder, yumeStar, type ThreadHistory } from "./git.ts";
import { handleYumeMcpRequest } from "./mcp/yume-server.ts";
import type { Store } from "./store.ts";
import type { TerminalManager } from "./terminal.ts";
import { checkDir, type SettingsService } from "./settings.ts";
import type { ThreadService } from "./threads.ts";
import { probePage } from "./browser.ts";
import { FileStreams } from "./file-stream.ts";
import { systemFile } from "./file-system.ts";
import { externalImagePath, listFolder, OutsideView, readExternalImage, readPreview, type FileRoots } from "./files.ts";
import { findFiles, invalidateFileIndex } from "./find-files.ts";
import { serveFrame } from "./frame.ts";
import { sessionFor } from "./handoff.ts";
import { PullRequests } from "./pull-request.ts";
import { SendReceipts } from "./send-receipts.ts";
import { searchMessages } from "./search.ts";
import type { T3ImportService } from "./t3/import.ts";
import type { UsageService } from "./usage.ts";
import { handlePair, Pairing } from "./pairing.ts";
import { readServeStatus, readTailnetHost, servedAddress } from "./tailscale.ts";
import type { TunnelService } from "./tunnel.ts";
import { serveWeb } from "./web.ts";
import type { BakuService } from "./baku/service.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";
import { worktreeTop } from "./worktree-setup.ts";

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
  devices: DeviceService;
  tunnel: TunnelService;
  /** How `tailscale serve` is read; tests give their own. */
  serveStatus?: typeof readServeStatus;
  heartbeatMs?: number;
}

type Handlers = {
  [M in RpcMethod]: (params: ReturnType<(typeof rpcParamSchemas)[M]["parse"]>, session: Session) => Promise<RpcResults[M]> | RpcResults[M];
};

interface Session {
  ws: WebSocket;
  authed: boolean;
  /** Came through the public tunnel: only a paired phone signs in there. */
  gateway: boolean;
  /** The paired phone it signs in as; null: a holder of the token. */
  device: string | null;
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
/**
 * A phone goes away without a word (no network, out of battery, asleep): it would pass for connected,
 * its notifications would not be sent and all it misses would pile up here. Cloudflare also closes
 * what stays silent for 100 s.
 */
const HEARTBEAT_MS = 25_000;
/** What a slow network brings between two beats. */
const SLOW_BEAT_BYTES = 1024 * 1024;
/** A client this far behind (slow network) skips pictures of a Baku's screen instead of piling them up. */
const MAX_BEHIND_BYTES = 1024 * 1024;
/** Largest frame through the public tunnel, where anybody can send one: the app shrinks its pictures. */
const GATEWAY_MAX_FRAME = 24 * 1024 * 1024;
/** Connections of the public tunnel that have not signed in yet. */
const GATEWAY_MAX_WAITING = 16;

function requireOwner(session: Pick<Session, "device">) {
  if (session.device !== null) throw new RpcError("unauthorized", "Only from the computer");
}

/** The dispatcher authenticates every RPC. Only the owner can preview external tool images.
 * Launching an application also requires a local daemon. */
export function fileHandlers(roots: (id: string) => FileRoots, streams: FileStreams, mode: DaemonConfig["mode"], hasImage: (threadId: string, path: string) => boolean) {
  type FileRequest = { threadId: string; path: string };
  function external(threadId: string, file: string, session: Pick<Session, "device">) {
    requireOwner(session);
    const path = externalImagePath(file);
    if (!path || !hasImage(threadId, path)) throw new RpcError("bad_request", "Path outside the project");
    return readExternalImage(path);
  }
  return {
    "files.read": async (p: FileRequest, session: Pick<Session, "device">) => {
      const { cwd } = roots(p.threadId);
      return isAbsolute(p.path) ? external(p.threadId, p.path, session) : readPreview(cwd, p.path);
    },
    "files.view": async (p: FileRequest, session: Pick<Session, "device">) => {
      try {
        return await streams.view(session, p.threadId, p.path);
      } catch (err) {
        if (!(err instanceof OutsideView)) throw err;
        // Return the validated bytes directly. A stream could reopen a different file.
        return { ...await external(p.threadId, err.path, session), canOpen: false };
      }
    },
    "files.system": (p: FileRequest & { action: "open" | "reveal" }, session: Pick<Session, "device">) => {
      requireOwner(session);
      if (mode !== "local") throw new RpcError("bad_request", "Files open on the computer running Yume only.");
      return systemFile(roots(p.threadId), p.path, p.action);
    },
  };
}

export function startServer(deps: ServerDeps): Promise<Server> {
  const { config, store, providers, turns, threads, compare, terminals, mcp, bus, info, settings, usage, bakus, artifacts, looker, t3, devices, tunnel, serveStatus = readServeStatus, heartbeatMs = HEARTBEAT_MS } = deps;
  const pairing = new Pairing();

  const pairOptions = { pairing, token: config.token, pairDevice: devices.pair.bind(devices) };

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
  const fileRoots = (threadId: string) => {
    const thread = requireThread(threadId);
    return { cwd: thread.cwd, attachments: join(config.dataDir, "attachments", thread.id) };
  };
  const streams = new FileStreams(fileRoots, config);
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
  /** Where git writes for a thread: its worktree, checked to be still its own. Never `cwd` then, which goes back to the project once the worktree is removed. */
  const writableFolder = async (thread: Thread, expectedRevision?: string) => {
    const cwd = thread.worktree ? await worktreeTop(requireProject(thread.projectId).path, thread.worktree) : thread.cwd;
    if (expectedRevision && (await gitStatus(cwd, { review: true })).revision !== expectedRevision) {
      throw new RpcError("conflict", "These changes have moved since you last saw them. Review them again.");
    }
    return cwd;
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
  // Two clients must not both approve the same revision and then write over one another.
  const changing = new Set<string>();
  const gitChange = <T,>(threadId: string, run: (thread: Thread) => Promise<T>) =>
    gitAction(threadId, (thread) => turns.gate.run(thread.projectId, async () => {
      if (thread.archivedAt) throw new RpcError("conflict", "This thread is archived");
      const project = requireProject(thread.projectId).path;
      if (changing.has(project)) throw new RpcError("conflict", "Another Git action is in progress in this project. Try again when it finishes.");
      changing.add(project);
      try {
        return await run(thread);
      } finally {
        changing.delete(project);
      }
    }));
  /** History reads also work on archived threads and never trigger a status refresh. */
  const readHistory = <T,>(threadId: string, read: (history: ThreadHistory) => Promise<T>) =>
    gitAction(threadId, async (thread) => read(await gitHistory(requireProject(thread.projectId).path, thread)), false);
  /** The folder of a thread, opened in another app of this computer. */
  const openFolder = (threadId: string, open: (cwd: string) => Promise<void>) => {
    if (config.mode !== "local") throw new RpcError("bad_request", "Folders open on the computer running Yume only.");
    return gitAction(
      threadId,
      async (thread) => {
        await open(thread.cwd);
        return { ok: true } as const;
      },
      false,
    );
  };

  const pullRequests = new PullRequests();
  const receipts = new SendReceipts(store);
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
      const { projectId, ...patch } = p;
      const project = Object.keys(patch).length ? store.updateProject(projectId, patch)! : existing;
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
        worktreeTitle: p.worktreeTitle,
        workspace: p.workspace,
        parentThreadId: p.parentThreadId,
      }),
    "threads.update": async ({ threadId, archived, ...patch }) => {
      let existing = requireThread(threadId);
      const { providerId } = patch;
      if (providerId !== undefined && providerId !== existing.providerId && turns.isRunning(threadId)) throw new RpcError("conflict", "Turn in progress");
      if (providerId !== undefined && !providers.get(providerId)) throw new RpcError("bad_request", `Unknown provider: ${providerId}`);
      if (existing.bakuId) {
        // Its mode is not a choice: it is what keeps its agent to its own folder.
        if (archived !== undefined || patch.mode !== undefined) requireOwnThread(threadId);
        if (providerId !== undefined) bakus.assertDrives(providerId);
      }
      if (archived !== undefined) {
        existing = archived ? await threads.settle(threadId, false) : await threads.reopen(threadId);
        if (!Object.keys(patch).length) return existing;
      }
      if (patch.title !== undefined) turns.manualTitle(threadId);
      const thread = store.updateThread(threadId, {
        ...patch,
        // Switching agent resumes that agent's own session in this thread, or starts a new one.
        ...(providerId !== undefined && providerId !== existing.providerId ? { providerSessionId: sessionFor(existing, providerId) } : {}),
        // Its settings are not activity: the thread keeps its place among the latest ones.
        updatedAt: existing.updatedAt,
      });
      bus.publish({ type: "thread.updated", thread });
      return thread;
    },
    "threads.agentNote": async (p) => ({ text: await turns.agentNote(requireOwnThread(p.threadId).id) }),
    "threads.settle": (p) => threads.settle(requireOwnThread(p.threadId).id, p.removeWorktree),
    "threads.delete": async (p) => {
      const left = await threads.delete(requireOwnThread(p.threadId).id);
      return { ok: true, ...(left.length && { left }) };
    },
    "threads.messages": (p) => turns.messages(p.threadId),
    "threads.search": (p, s) => {
      const search = ++s.searches;
      return searchMessages(store, p.query, p.limit, () => s.searches !== search || s.ws.readyState !== s.ws.OPEN);
    },
    "threads.rewind": (p) => threads.rewind(p.threadId, p.messageId, p.restoreFiles, p.includeAttachments, p.expectedLastMessageId),
    "threads.draft": (p) => threads.draft(p),
    "threads.checkpoints": (p) => threads.checkpoints(requireThread(p.threadId).id),
    "threads.subscribe": (p, s) => {
      s.subscriptions.add(p.threadId);
      return { ok: true };
    },
    "threads.unsubscribe": (p, s) => {
      s.subscriptions.delete(p.threadId);
      return { ok: true };
    },
    "threads.receipt": (p) => receipts.read(p),
    "threads.send": (p) => receipts.send(p, async (receipt) => {
      await threads.bringBack(p.threadId);
      const again = p.filesOf ? threads.filesOf(p.threadId, p.filesOf) : [];
      const sent = turns.submit(p.threadId, p.text, [...again, ...(p.attachments ?? [])], p.delivery ?? "now", { design: p.design, answerTo: p.answerTo }, receipt);
      const { bakuId } = requireThread(p.threadId);
      // Also for a message that waits its turn: the Baku may be waiting for its mouse.
      if (bakuId) bakus.handBack(bakuId);
      return sent;
    }),
    "threads.queue": (p) => turns.queue(requireThread(p.threadId).id),
    "threads.dequeue": (p) => {
      const attachments = p.files ? turns.queuedFiles(p.threadId, p.queueId) : undefined;
      return { ok: turns.dequeue(p.threadId, p.queueId), attachments };
    },
    "threads.promote": (p) => ({ ok: turns.promote(p.threadId, p.queueId) }),
    "approvals.list": (p) => turns.listApprovals(p.threadId),
    "approvals.allowed": (p) => turns.allowedNames(p.threadId),
    "approvals.askAgain": (p) => {
      turns.askAgain(p.threadId);
      return { ok: true };
    },
    "threads.interrupt": (p) => ({ ok: turns.interrupt(p.threadId) }),
    "threads.compact": async (p) => ({ outcome: await turns.compact(p.threadId) }),
    "approvals.respond": (p) => ({ ok: turns.respondApproval(p.threadId, p.requestId, p.decision, p.remember) }),
    "threads.usage": (p) => turns.threadUsage(requireThread(p.threadId).id),
    "threads.failure": (p) => ({ error: turns.lastFailure(requireThread(p.threadId)) }),
    "git.status": (p) => gitStatus(requireThread(p.threadId).cwd, { review: true }),
    "git.log": (p) => readHistory(p.threadId, gitLog),
    "git.overview": (p) => readHistory(p.threadId, (history) => gitOverview(history, requireThread(p.threadId).worktree)),
    "git.pullRequestStatus": (p) => readHistory(p.threadId, (history) => pullRequests.read(history, p.refresh)),
    "git.commitFiles": (p) => readHistory(p.threadId, (history) => gitCommitFiles(history, p.commit)),
    "git.commitDiff": (p) => readHistory(p.threadId, (history) => gitCommitDiff(history, p.commit, p.path, p)),
    "git.diff": (p) => {
      const thread = requireThread(p.threadId);
      if (!p.committed) return gitDiff(thread.cwd, p.path, { oldPath: p.oldPath, images: p.images });
      if (!thread.worktree) return committedRootDiff(requireProject(thread.projectId).path, thread, p.path, { oldPath: p.oldPath, images: p.images });
      const { worktree, project } = worktreeOf(thread);
      return committedDiff(project.path, worktree, p.path, { oldPath: p.oldPath, images: p.images });
    },
    "git.discard": (p) => gitChange(p.threadId, async (thread) => {
      await gitDiscard(await writableFolder(thread, p.expectedRevision), p.path);
      return { ok: true } as const;
    }),
    "git.discardAll": (p) =>
      gitChange(p.threadId, async (thread) => {
        // Only a worktree is the thread's own: the project folder may hold the user's work.
        if (!thread.worktree) throw new RpcError("bad_request", "Only a worktree thread can drop all its changes.");
        if (turns.isRunning(thread.id)) throw new RpcError("conflict", "Stop the agent first.");
        await gitDiscardAll(await writableFolder(thread, p.expectedRevision));
        return { ok: true } as const;
      }),
    "git.commit": (p) => gitChange(p.threadId, async (thread) => gitCommit(await writableFolder(thread, p.expectedRevision), p.message, p.paths)),
    "git.branch": (p) => gitAction(p.threadId, (thread) => {
      if (!thread.worktree) return gitRootBranch(requireProject(thread.projectId).path, thread);
      const { worktree, project } = worktreeOf(thread);
      return gitBranch(project.path, worktree);
    }, false),
    "git.merge": (p) =>
      gitChange(p.threadId, (thread) => {
        const { worktree, project } = worktreeOf(thread);
        if (turns.isRunning(thread.id)) throw new RpcError("conflict", "Stop the agent first.");
        return gitMerge(project.path, worktree, p.expected);
      }),
    "github.yumeStar": async ({ action }) => config.mode === "local" && !config.enableMock && yumeStar(action),
    "git.pullRequest": (p) => gitChange(p.threadId, async (thread) => {
      const { worktree } = worktreeOf(thread);
      const opened = await gitPullRequest({ ...worktree, path: await writableFolder(thread) }, p.expectedHead);
      pullRequests.forget();
      return opened;
    }),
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
    "files.reveal": (p) => openFolder(p.threadId, revealFolder),
    "files.openInEditor": (p) => openFolder(p.threadId, openFolderInEditor),
    "files.list": (p) => listFolder(rootOf(p), p.path),
    "files.find": (p) => findFiles(rootOf(p), p.query, p.mode),
    ...fileHandlers(fileRoots, streams, config.mode, (id, path) => turns.hasExternalImage(id, path)),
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
    "terminal.list": (p) => terminals.list(requireThread(p.threadId).id),
    "terminal.open": (p) => threads.openTerminal(p.threadId, p.cols, p.rows, p.slot, p.expectedTerminalId),
    "terminal.input": (p) => {
      try {
        terminals.write(p.terminalId, p.data);
      } catch (err) {
        if (err instanceof RpcError) throw err;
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
    "pairing.start": async (_p, s) => {
      requireOwner(s);
      const address = await tailnetAddress();
      return { ...pairing.start(), ...address };
    },
    "devices.list": () => devices.list(),
    "devices.remove": (p, s) => {
      if (s.device !== p.deviceId) requireOwner(s);
      if (!devices.remove(p.deviceId)) throw new RpcError("not_found", "Device not found");
      for (const other of sessions) if (other.device === p.deviceId && other !== s) other.ws.close(CloseCodes.unauthorized, "removed");
      // Itself: after its answer.
      if (s.device === p.deviceId) setTimeout(() => s.ws.close(CloseCodes.unauthorized, "removed"), 100);
      return { ok: true };
    },
    "devices.push": (p, s) => {
      if (!s.device) throw new RpcError("bad_request", "Only from a paired phone");
      devices.setPush(s.device, p);
      return { ok: true };
    },
    "remote.tailnetHost": (_p, s) => {
      requireOwner(s);
      return readTailnetHost();
    },
    "remote.addresses": async () => {
      const { url: tailnet } = await tailnetAddress();
      const { url: tunneled } = tunnel.get();
      const all: { kind: RemoteAddress["kind"]; url: string | null }[] = [
        { kind: "tailnet", url: tailnet },
        { kind: "public", url: config.publicUrl?.startsWith("https://") ? new URL(config.publicUrl).origin : null },
        { kind: "tunnel", url: tunneled },
      ];
      return all.filter((a): a is RemoteAddress => a.url !== null);
    },
    "tunnel.status": () => tunnel.get(),
    "tunnel.start": (_p, s) => {
      requireOwner(s);
      void tunnel.start();
      return tunnel.get();
    },
    "tunnel.stop": (_p, s) => {
      requireOwner(s);
      return tunnel.stop();
    },
    "gateway.task": (p, s) => {
      requireOwner(s);
      requireOwnThread(p.threadId);
      return grantsFor(store).manage(p.threadId, p.action);
    },
    "skills.manage": (p, s) => {
      requireOwner(s);
      return manageSkills(p);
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

  async function tailnetAddress() {
    // The port in use, which is not the one asked for when that was 0.
    const { port } = http.address() as AddressInfo;
    const status = await serveStatus();
    return { ...(status ? servedAddress(status, port) : { url: null, problem: "no-tailscale" as const }), port };
  }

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
    if (path.startsWith("/file/")) {
      if (overFunnel(req) || !originAllowed(req, config)) res.writeHead(403).end();
      else void streams.serve(path.slice("/file/".length), req, res);
      return;
    }
    if (serveFrame(path, res)) return;
    if (path === PAIR_PATH) {
      if (overFunnel(req) || (req.headers.origin && !originAllowed(req, config))) res.writeHead(403).end();
      else handlePair(req, res, pairOptions);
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
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req, false));
  });

  /**
   * What the public tunnel leads to: pairing and the WebSocket of the mobile app, and nothing else.
   * `/mcp`, the app, the frames and the token itself stay out of reach whatever is asked.
   */
  tunnel.openGateway = () => {
    const gateway = createServer((req, res) => {
      if (pathOf(req) === PAIR_PATH && !req.headers.origin) handlePair(req, res, { ...pairOptions, token: null });
      else res.writeHead(404).end();
    });
    const gatewayWss = new WebSocketServer({ noServer: true, maxPayload: GATEWAY_MAX_FRAME });
    gateway.on("upgrade", (req, socket, head) => {
      const waiting = [...sessions].filter((s) => s.gateway && !s.authed).length;
      if (pathOf(req) !== "/ws" || !sameOrigin(req) || waiting >= GATEWAY_MAX_WAITING) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      gatewayWss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req, true));
    });
    return new Promise((resolve, reject) => {
      gateway.once("error", reject);
      const close = () => {
        gateway.close();
        gateway.closeAllConnections();
        // Once upgraded, a connection is no longer one of the server.
        for (const ws of gatewayWss.clients) ws.terminate();
        gatewayWss.close();
      };
      gateway.listen(0, "127.0.0.1", () => resolve({ port: (gateway.address() as AddressInfo).port, close }));
    });
  };

  function onConnection(ws: WebSocket, req: IncomingMessage, gateway: boolean) {
    const session: Session = { ws, authed: false, gateway, device: null, subscriptions: new Set(), watching: new Set(), searches: 0 };
    sessions.add(session);

    // Non-browser clients (Tauri app on the Rust side, CLI): Authorization header accepted.
    const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (bearer && !gateway && tokenMatches(bearer, config.token)) authenticate(session);

    const timer = setTimeout(() => {
      if (!session.authed) ws.close(CloseCodes.authTimeout, "auth timeout");
    }, AUTH_TIMEOUT_MS);

    /** What both sides sign with: the token, or the key of the phone once it said which one it is. */
    let secret = config.token;

    const onFrame = async (frame: ClientFrame) => {
      if (!session.authed) {
        if (frame.t === "challenge" && !session.nonces && typeof frame.nonce === "string") {
          const key = typeof frame.device === "string" ? devices.key(frame.device) : undefined;
          if (frame.device !== undefined || gateway) {
            // Removed since, or never paired.
            if (!key) return ws.close(CloseCodes.unauthorized, "unknown device");
            secret = key;
            session.device = frame.device!;
          }
          const nonce = newNonce();
          session.nonces = `${frame.nonce}:${nonce}`;
          return send(ws, { t: "proof", proof: await proofOf(secret, `daemon:${frame.nonce}`), nonce });
        }
        if (frame.t !== "auth") return ws.close(CloseCodes.unauthorized, "auth required");
        if (frame.protocol !== PROTOCOL_VERSION) return ws.close(CloseCodes.protocolMismatch, "protocol mismatch");
        const proven = session.nonces ? tokenMatches(String(frame.proof), await proofOf(secret, `client:${session.nonces}`)) : false;
        if (!proven && (session.device || gateway || typeof frame.token !== "string" || !tokenMatches(frame.token, config.token))) {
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

    const { socket } = req;
    /** Bytes it has read, as far as its last answer tells. */
    let read = 0;
    /** The ping that waits for its answer: the bytes sent before it, and the beats it may still take. */
    let ping: { after: number; beats: number } | null = null;
    ws.on("pong", () => {
      if (ping) read = ping.after;
      ping = null;
      if (session.device && session.authed) devices.heard(session.device);
    });
    const heartbeat = setInterval(() => {
      if (!session.authed) return;
      if (ping) {
        if (ping.beats-- <= 0) ws.terminate();
        return;
      }
      // A heavy answer is read first, and nothing here tells a slow network from a phone that is gone.
      ping = { after: socket.bytesWritten, beats: Math.floor((socket.bytesWritten - read) / SLOW_BEAT_BYTES) };
      ws.ping();
    }, heartbeatMs);

    ws.on("close", () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
      sessions.delete(session);
      streams.revoke(session);
      if (session.device && session.authed) devices.left(session.device, !ping);
      for (const bakuId of session.watching) void bakus.watch(bakuId, false).catch((err: unknown) => console.error("[baku]", err));
    });
  }

  function authenticate(session: Session) {
    // Signed in already, or gone while it was signing in: a phone counted now would stay online for ever.
    if (session.authed || !sessions.has(session)) return;
    // Removed while it was signing in.
    if (session.device && !devices.key(session.device)) return session.ws.close(CloseCodes.unauthorized, "removed");
    session.authed = true;
    if (session.device) devices.came(session.device);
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
    if (event.type === "git.changed") invalidateFileIndex(() => store.getThread(event.threadId)?.cwd);
    const threadId = threadScope(event);
    let payload: string | null = null;
    for (const s of sessions) {
      if (!s.authed) continue;
      if (threadId && !s.subscriptions.has(threadId)) continue;
      if (event.type === "baku.frame" || event.type === "baku.pointer") {
        if (!s.watching.has(event.bakuId)) continue;
        if (event.type === "baku.frame" && s.ws.bufferedAmount > MAX_BEHIND_BYTES) continue;
      }
      if (s.ws.readyState === s.ws.OPEN) {
        payload ??= JSON.stringify({ t: "evt", event });
        s.ws.send(payload);
      }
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
    case "reply.suggested":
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
    // The mobile app at the address the user gave: it names it as its origin, and pages of that address are the daemon's own.
    if (config.publicUrl && origin === new URL(config.publicUrl).origin) return true;
    // Locally, any page served from loopback (Vite on another port, preview) is accepted.
    return config.mode === "local" && (hostname === "localhost" || hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** For the gateway, which serves no page: the mobile app names the address it calls as its origin, or none. */
function sameOrigin(req: IncomingMessage): boolean {
  const { origin, host } = req.headers;
  return !origin || (URL.canParse(origin) && new URL(origin).host === host);
}

/** A request from the public internet, through `tailscale funnel`, which marks them and drops such a header sent by a client. */
function overFunnel(req: IncomingMessage): boolean {
  return req.headers["tailscale-funnel-request"] !== undefined;
}
