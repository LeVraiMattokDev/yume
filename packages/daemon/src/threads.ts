import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXECUTION_MODES, type ExecutionMode, type Message, type Project, type RpcParams, type RpcResult, type Thread, type ThreadWorktree } from "@yume/protocol";
import { checkpointRef, dropCheckpoints, hasCheckpoint, restoreCheckpoint } from "./checkpoints.ts";
import { branchToDrop, createWorktree, discardWorktree, folderId, forgetWorktree, git, isBranch, isTakenOver, removeWorktree, restoreWorktree, saveWorktree, type StartPoint } from "./git.ts";
import { forAgents } from "./handoff.ts";
import { NestedLook, refuseNestedWork } from "./nested-repos.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { SettingsService } from "./settings.ts";
import { newId, type Store } from "./store.ts";
import type { TerminalManager } from "./terminal.ts";
import { Trash, type Doomed } from "./trash.ts";
import { RpcError, type EventBus, type TurnRunner } from "./turns.ts";
import { worktreeTop } from "./worktree-setup.ts";

export interface ThreadServiceDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  terminals: TerminalManager;
  bus: EventBus;
  settings: SettingsService;
  dataDir: string;
}

export interface CreateThreadInput {
  /** Omitted: thread without a project, in the scratch folder. */
  projectId?: string;
  /** Omitted: default provider of the settings. */
  providerId?: string;
  model?: string | null;
  title?: string;
  worktreeTitle?: string;
  mode?: ExecutionMode;
  /** Most freedom the default mode may give, for a thread an agent starts. */
  maxMode?: ExecutionMode;
  /** Omitted: the `defaultEffort` setting. Null: the agent's own setting. */
  effort?: string | null;
  workspace?: "root" | "worktree";
  /** Where its worktree starts. Omitted: the project folder's current commit. */
  from?: StartPoint;
  parentThreadId?: string | null;
  /** Conversation of a Baku, which works in a folder of its own. */
  baku?: { id: string; cwd: string };
}

/** Whether a mode lets an agent do more than another one. */
export const isFreer = (mode: ExecutionMode, than: ExecutionMode) => EXECUTION_MODES.indexOf(mode) > EXECUTION_MODES.indexOf(than);
const lowestMode = (mode: ExecutionMode, max = mode) => (isFreer(mode, max) ? max : mode);

const needsSetup = ({ setup }: Project) => Boolean(setup && (setup.copy.length || setup.install));

/** Creating, settling, deleting and reading threads: shared by the WebSocket and Yume's MCP server. */
export class ThreadService {
  private readonly trash: Trash;
  /** End of the last operation asked for on a thread. */
  private readonly lastOn = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: ThreadServiceDeps) {
    this.trash = new Trash(deps.dataDir, ".trash", (threadId) => deps.store.getThread(threadId) !== undefined);
  }

  /** One at a time on a thread: `work` gets it as the operation before left it. */
  private async alone<T>(threadId: string, work: (thread: Thread, requested: Thread) => Promise<T>): Promise<T> {
    const { store, turns } = this.deps;
    const find = () => {
      const thread = store.getThread(threadId);
      if (!thread) throw new RpcError("not_found", "Thread not found");
      return thread;
    };
    const requested = find();
    return turns.gate.run(requested.projectId, async () => {
      const done = (this.lastOn.get(threadId) ?? Promise.resolve()).then(() => work(find(), requested));
      const over = done.catch(() => {});
      this.lastOn.set(threadId, over);
      try {
        return await done;
      } finally {
        if (this.lastOn.get(threadId) === over) this.lastOn.delete(threadId);
      }
    });
  }

  /** Opening a shell waits for any operation that could move or remove its working folder. */
  openTerminal(threadId: string, cols: number, rows: number, slot?: number, expectedTerminalId?: string | null) {
    return this.alone(threadId, async (thread, requested) => {
      if (thread.cwd !== requested.cwd || thread.archivedAt !== requested.archivedAt) {
        throw new RpcError("conflict", "Thread changed while opening the terminal. Try again.");
      }
      // After a worktree is archived its cwd can point at the project folder instead.
      if (thread.archivedAt) throw new RpcError("conflict", "This thread is archived");
      try {
        return await this.deps.terminals.open(thread.id, thread.worktree?.path ?? thread.cwd, cols, rows, slot, expectedTerminalId);
      } catch (err) {
        if (err instanceof RpcError) throw err;
        throw new RpcError("bad_request", err instanceof Error ? err.message : String(err));
      }
    });
  }

  private parentForCreation(id?: string | null): Thread | null {
    if (!id) return null;
    const parent = this.deps.store.getThread(id);
    if (!parent) throw new RpcError("not_found", "Parent thread not found");
    if (parent.archivedAt) throw new RpcError("conflict", "Parent thread is archived");
    if (this.deps.turns.isClosing(id)) throw new RpcError("conflict", "Parent thread is being closed");
    return parent;
  }

  async create(input: CreateThreadInput): Promise<Thread> {
    const { store, turns } = this.deps;
    const parent = this.parentForCreation(input.parentThreadId);
    const project = input.projectId ? store.getProject(input.projectId) : this.scratchProject();
    if (!project) throw new RpcError("not_found", "Project not found");
    // The thread's project and its parent's (a sub-agent can live in another one): refused while either
    // is being removed, and such a removal waits for this creation to end.
    const projectIds = parent ? [project.id, parent.projectId] : [project.id];
    return turns.gate.run(projectIds, () => this.createIn(project, projectIds, input));
  }

  private async createIn(project: Project, projectIds: string[], input: CreateThreadInput): Promise<Thread> {
    const { store, providers, bus, dataDir, settings, turns } = this.deps;
    if (project.scratch && input.workspace === "worktree") throw new RpcError("bad_request", "No worktree without a project");
    const providerId = input.providerId ?? settings.get().defaultProviderId ?? "claude-code";
    const adapter = providers.get(providerId);
    if (!adapter) throw new RpcError("bad_request", `Unknown provider: ${providerId}`);

    const id = newId("thr");
    let worktree: ThreadWorktree | null = null;
    if (input.workspace === "worktree") {
      try {
        worktree = await createWorktree({
          repo: project.path,
          root: join(dataDir, "worktrees"),
          projectName: project.name,
          threadId: id,
          title: input.worktreeTitle || input.title || project.name,
          from: input.from,
        });
      } catch (err) {
        throw new RpcError("bad_request", err instanceof Error ? err.message : String(err));
      }
    }
    if (worktree && needsSetup(project)) worktree.bare = true;
    let thread: Thread;
    try {
      // While the worktree was being made, a project removal may have begun or the parent closed.
      turns.gate.assertOpen(...projectIds);
      if (worktree) this.parentForCreation(input.parentThreadId);
      thread = store.createThread({
        id,
        projectId: project.id,
        providerId,
        model: input.model ?? adapter.descriptor.defaultModel ?? null,
        title: input.title,
        mode: input.mode ?? lowestMode(settings.get().defaultMode, input.maxMode),
        effort: input.effort !== undefined ? input.effort : settings.get().defaultEffort,
        cwd: worktree?.path ?? input.baku?.cwd ?? project.path,
        worktree,
        parentThreadId: input.parentThreadId ?? null,
        bakuId: input.baku?.id,
      });
    } catch (err) {
      // Nothing references the new worktree: no folder or branch left behind.
      if (worktree) await discardWorktree(project.path, worktree);
      throw err;
    }
    bus.publish({ type: "thread.updated", thread });
    return thread;
  }

  /**
   * Removes a project from Yume, dereference only: refuses new work on it, waits for the work in flight,
   * stops its agents and terminals, then forgets it in the database. Folder, files, worktrees and branches stay on disk.
   */
  async removeProject(projectId: string): Promise<void> {
    const { store, turns, terminals, bus } = this.deps;
    const project = store.getProject(projectId);
    if (!project) throw new RpcError("not_found", "Project not found");
    if (project.scratch) throw new RpcError("bad_request", "The built-in project cannot be removed");
    await turns.gate.remove(projectId, async () => {
      const list = store.listThreads({ projectId, includeArchived: true });
      await Promise.all(list.map((t) => turns.halt(t.id)));
      for (const t of list) terminals.closeThread(t.id);
      store.deleteProject(projectId);
      // The database has removed the rows. Until then all drafts must remain recoverable.
      for (const t of list) turns.forgetQueue(t.id);
      bus.publish({ type: "project.deleted", projectId });
    });
  }

  /** The built-in project of threads without a project, created on first use, following the scratch folder setting. */
  scratchProject() {
    const { store, settings, bus } = this.deps;
    const dir = settings.scratchDir();
    let project = store.getScratchProject();
    if (!project) {
      project = store.createProject({ name: "Scratch", path: dir, scratch: true });
      bus.publish({ type: "project.updated", project });
    } else if (project.path !== dir) {
      project = store.setProjectPath(project.id, dir) ?? project;
      bus.publish({ type: "project.updated", project });
    }
    return project;
  }

  /**
   * Settle: stops the turn and all terminals, archives the thread with its queue. If asked, removes the worktree: its
   * pending changes go to the branch, which stays. When they cannot be committed, when another repository in there holds
   * work of its own, or when git keeps the worktree, nothing is archived and the answer says why.
   * `look`: that of the request, when it settles several threads.
   */
  async settle(threadId: string, removeWorktreeDir: boolean, look = new NestedLook()): Promise<Thread> {
    return this.alone(threadId, (thread) => this.deps.turns.pauseFor(threadId, "close", () => this.settleIn(thread, removeWorktreeDir, look)));
  }

  private async settleIn(thread: Thread, removeWorktreeDir: boolean, look: NestedLook): Promise<Thread> {
    const { store, terminals, bus } = this.deps;
    const threadId = thread.id;
    // First: nothing it runs may write once the changes are saved.
    terminals.closeThread(threadId);
    // The date of its last activity stays: reopened, it goes back to its place.
    let patch: Partial<Thread> = { archivedAt: Date.now(), status: "idle", updatedAt: store.getThread(threadId)!.updatedAt };
    const project = store.getProject(thread.projectId);
    if (removeWorktreeDir && thread.worktree && project) {
      if (await isTakenOver(project.path, thread.worktree)) {
        throw new RpcError("conflict", `Something else took the place of its worktree (${thread.worktree.path}): nothing was changed. Move it away first, or archive the thread without removing it.`);
      }
      try {
        const { worktree } = thread;
        const check = () => refuseNestedWork(project.path, worktree, look);
        await check();
        await saveWorktree(worktree, thread.title);
        // Again: a hook of the project may have made a repository since.
        patch = { ...patch, worktree: await removeWorktree(project.path, worktree, { check }), cwd: project.path };
      } catch (err) {
        throw new RpcError("conflict", (err as Error).message);
      }
    }
    // A settled thread cannot rewind: its checkpoints would only weigh on the repository.
    await this.forgetCheckpoints(thread);
    const updated = store.updateThread(threadId, patch);
    bus.publish({ type: "thread.updated", thread: updated });
    return updated;
  }

  /**
   * Deletes a thread with what it left on the disk: its worktree and the branch made for it, merged or not,
   * its checkpoints and its attachments. While a program uses one of these files, the thread stays whole.
   * What took the place of the worktree, or of a folder set aside, is not the thread's: it stays. So does a folder that
   * nothing tells from another one, on a disk without creation dates. Answers what stays: these folders, and the branch
   * when the worktree is one of them.
   */
  async delete(threadId: string): Promise<string[]> {
    return this.alone(threadId, (thread) => this.deps.turns.pauseFor(threadId, "close", () => this.deleteIn(thread)));
  }

  private async deleteIn(thread: Thread): Promise<string[]> {
    const { store, turns, terminals, bus, dataDir } = this.deps;
    const { id: threadId, projectId, worktree } = thread;
    terminals.closeThread(threadId);
    const repo = store.getProject(projectId)!.path;
    const branchHead = worktree && (await branchToDrop(repo, worktree));
    const files: Doomed[] = [{ path: join(dataDir, "attachments", threadId) }];
    const folders = worktree ? [worktree.path, ...(worktree.aside ?? [])] : [];
    for (const path of folders) {
      // Read before the check: what comes there from now on has another one.
      const id = await folderId(path);
      if (await isTakenOver(repo, worktree!, path)) console.warn(`[threads] left alone, not known as a folder of ${threadId}: ${path}`);
      else if (id) files.push({ path, id });
      else if (existsSync(path)) console.warn(`[threads] left alone, nothing would tell it from another folder: ${path}`);
    }
    const held = await this.trash.hold(threadId, files).catch((err: unknown) => {
      console.error(`[threads] could not delete ${threadId}`, err);
      throw new RpcError("conflict", `A program still uses the files of this thread${worktree ? ` (${worktree.path})` : ""}. Close it, then delete the thread again.`);
    });
    const left = folders.filter((path) => existsSync(path));
    try {
      store.deleteThread(threadId);
    } catch (err) {
      await held.restore();
      throw err;
    }
    held.drop();
    turns.forgetQueue(threadId);
    bus.publish({ type: "thread.deleted", threadId, projectId });
    // The thread is gone: what git keeps of it no longer decides anything.
    await this.forgetCheckpoints(thread);
    if (worktree) await forgetWorktree(repo, worktree, branchHead).catch((err: unknown) => console.error(`[threads] could not forget ${worktree.branch}`, err));
    if (worktree && left.includes(worktree.path) && (await isBranch(repo, worktree.branch).catch(() => false))) left.push(worktree.branch);
    return left;
  }

  /** Reopens a settled thread, in its worktree: one removed meanwhile comes back from its branch, so the thread never moves to the project folder. */
  async reopen(threadId: string, reason: "explicit" | "missing" = "explicit"): Promise<Thread> {
    const { store, bus } = this.deps;
    return this.alone(threadId, async (thread) => {
      // Another operation may have restored the folder or finished archiving the thread while we waited.
      if (reason === "missing") {
        if (thread.archivedAt) throw new RpcError("conflict", "This thread is archived");
        if (!thread.worktree || existsSync(thread.worktree.path)) return thread;
      }
      const project = store.getProject(thread.projectId)!;
      const check = () => refuseNestedWork(project.path, thread.worktree!);
      let worktree =
        thread.worktree &&
        (await restoreWorktree(project.path, thread.worktree, check).catch((err: Error) => {
          throw new RpcError("conflict", err.message);
        }));
      // What git ignores went with the folder.
      if (worktree && worktree !== thread.worktree && needsSetup(project)) worktree = { ...worktree, bare: true };
      const updated = store.updateThread(threadId, { archivedAt: null, updatedAt: thread.updatedAt, worktree, ...(worktree && existsSync(worktree.path) ? { cwd: worktree.path } : {}) });
      bus.publish({ type: "thread.updated", thread: updated });
      if (worktree) bus.publish({ type: "git.changed", threadId });
      return updated;
    });
  }

  /** Before a message: a worktree deleted by hand comes back too, or the thread could not go on. */
  async bringBack(threadId: string): Promise<void> {
    const thread = this.deps.store.getThread(threadId);
    if (thread?.worktree && !thread.archivedAt && !existsSync(thread.worktree.path)) await this.reopen(threadId, "missing");
  }

  /** Read the complete draft before the client asks to dequeue or rewind. */
  draft(input: RpcParams<"threads.draft">): RpcResult<"threads.draft"> {
    const { store, turns } = this.deps;
    const { threadId } = input;
    if (!store.getThread(threadId)) throw new RpcError("not_found", "Thread not found");
    if (input.source === "message") {
      const message = this.userMessage(threadId, input.messageId);
      return { ...draftFields(message), attachments: attachmentsOf(message, "fail") };
    }

    const queued = turns.queue(threadId).find((m) => m.id === input.queueId);
    if (!queued) throw new RpcError("not_found", "Queued message not found in this thread");
    let attachments;
    try {
      attachments = turns.queuedFiles(threadId, input.queueId);
    } catch {
      throw new RpcError("conflict", "Could not read a queued attachment");
    }
    // Older clients taking a message out of the queue only get the files still on disk.
    if (attachments.length !== queued.attachments.length) throw new RpcError("conflict", "A queued attachment is missing");
    return { text: queued.text, design: queued.design, attachments };
  }

  /**
   * Rewind: removes a user message and everything after it, and gives its text and files back for the
   * composer. `restoreFiles` (worktree threads) also puts the files back as they were before that
   * turn. Every agent session of the thread is dropped: they remember the removed turns. The next
   * agent starts a new session and gets the remaining conversation (context handoff).
   */
  async rewind(threadId: string, messageId: string, restoreFiles: boolean, includeAttachments = true): Promise<RpcResult<"threads.rewind">> {
    const { store, turns, bus } = this.deps;
    return this.alone(threadId, (thread) => turns.pauseFor(threadId, "rewind", async () => {
      if (thread.archivedAt) throw new RpcError("conflict", "This thread is archived");
      const repo = store.getProject(thread.projectId)!.path;
      const messages = store.listMessages(threadId);
      const from = messages.findIndex((m) => m.id === messageId);
      const target = messages[from];
      if (!target || target.role !== "user") throw new RpcError("bad_request", "Rewind starts at one of your messages");
      // Clients that already have a copy of the draft can skip a second read.
      const files = includeAttachments ? { attachments: attachmentsOf(target) } : {};
      const removed = messages.slice(from);
      const turnIds = [...new Set(removed.map((m) => m.turnId).filter((t): t is string => Boolean(t)))];

      let restored = false;
      if (restoreFiles) {
        if (!thread.worktree || !target.turnId) throw new RpcError("bad_request", "Files can only be restored in a worktree thread");
        await worktreeTop(repo, thread.worktree).catch((err: Error) => {
          throw new RpcError("conflict", err.message);
        });
        const ref = checkpointRef(threadId, target.turnId);
        if (!(await hasCheckpoint(thread.worktree.path, ref))) throw new RpcError("bad_request", "No saved files for this message");
        await restoreCheckpoint(thread.worktree.path, ref);
        restored = true;
      }

      const updated = store.together(() => {
        store.removeMessages(threadId, removed.map((m) => m.id), turnIds);
        return store.updateThread(threadId, { providerSessionId: null, sessions: null, status: "idle" });
      });
      bus.publish({ type: "messages.removed", threadId, fromMessageId: messageId });
      bus.publish({ type: "thread.updated", thread: updated });
      if (restored) bus.publish({ type: "git.changed", threadId });
      if (thread.worktree && existsSync(repo)) {
        // The rewind is committed. A leftover checkpoint can still be removed on archive.
        await dropCheckpoints(repo, turnIds.map((t) => checkpointRef(threadId, t))).catch((err: unknown) => console.error(`[threads] could not drop checkpoints for ${threadId}`, err));
      }
      return { ...draftFields(target), ...files, restored };
    }));
  }

  private userMessage(threadId: string, messageId: string) {
    const message = this.deps.store.getMessage(threadId, messageId);
    if (message?.role !== "user") throw new RpcError("not_found", "User message not found in this thread");
    return message;
  }

  /** Files sent with a user's message. A retry may arrive after a rewind removed it. */
  filesOf(threadId: string, messageId: string) {
    return attachmentsOf(this.userMessage(threadId, messageId));
  }

  /** Turns whose files a rewind can restore. */
  checkpoints(threadId: string): string[] {
    const thread = this.deps.store.getThread(threadId);
    if (!thread?.worktree) return [];
    return this.deps.store
      .listEventsOfType(threadId, "checkpoint")
      .map((e) => e.turnId)
      .filter((t): t is string => Boolean(t));
  }

  /** Drops a thread's checkpoint refs (they live in the repository, not in the worktree). */
  async forgetCheckpoints(thread: Thread): Promise<void> {
    // Not from the worktree: another repository may be in its place.
    const repo = this.deps.store.getProject(thread.projectId)?.path;
    if (!repo || !existsSync(repo)) return;
    try {
      const prefix = `refs/yume/checkpoints/${thread.id}/`;
      const r = await git(repo, ["for-each-ref", "--format=%(refname)", prefix], { allowFail: true });
      if (r.code === 0) await dropCheckpoints(repo, r.stdout.split("\n").filter(Boolean));
    } catch {
      // Folder gone or not a repository: nothing to drop.
    }
  }

  /** A thread's last assistant reply, as text. */
  lastAssistantText(threadId: string): { text: string; state: Message["state"] | null } {
    const last = this.deps.turns.lastAssistantMessage(threadId);
    return { text: last ? messageText(last) : "", state: last?.state ?? null };
  }
}

function draftFields(message: Message) {
  const text = message.parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join("\n");
  const design = message.parts.find((part) => part.kind === "design")?.of;
  return { text, design };
}

/** Older clients can still take back a message whose files are no longer all on disk. */
function attachmentsOf(m: Message, missing: "skip" | "fail" = "skip") {
  return m.parts.flatMap((p) => {
    if (p.kind !== "attachment") return [];
    try {
      return [{ name: p.name, mime: p.mime, size: p.size, dataBase64: readFileSync(p.path, "base64") }];
    } catch (err) {
      if (missing === "skip" && (err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new RpcError("conflict", `Could not read attachment: ${p.name}`);
    }
  });
}

/** Text rendering of a message (text + summarized tools), for MCP clients. */
export function messageText(m: Message): string {
  return m.parts
    .map((p) => {
      switch (p.kind) {
        case "text":
          return p.text;
        case "tool":
          return `[${p.status === "error" ? "✗" : "✓"} ${forAgents(p).title}]`;
        case "attachment":
          return `[attachment: ${p.name}]`;
        case "approval":
          return `[approval ${p.status}: ${p.title}]`;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}
