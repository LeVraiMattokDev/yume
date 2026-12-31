import type { Comparison, ContenderChanges, DesignKind, ExecutionMode, GitDiff, Project, Thread, ThreadWorktree, WorktreeLeft } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import {
  changesSince,
  checkMergeTarget,
  checkThreadBranch,
  discardWorktree,
  gitCommit,
  gitDiff,
  gitDiffBetween,
  gitMerge,
  gitStatus,
  hasWorktree,
  isBranch,
  startPoint,
} from "./git.ts";
import { NestedLook } from "./nested-repos.ts";
import { newId, type Store } from "./store.ts";
import type { ThreadService } from "./threads.ts";
import type { AttachmentInput, EventBus, TurnRunner } from "./turns.ts";
import { worktreeTop } from "./worktree-setup.ts";

export interface StartComparisonInput {
  projectId: string;
  title: string;
  text: string;
  attachments?: AttachmentInput[];
  design?: DesignKind;
  mode?: ExecutionMode;
  contenders: { providerId: string; model: string | null; effort: string | null }[];
}

/** One value per project in the `settings` table: the list of its comparisons. */
const settingKey = (projectId: string) => `compare.${projectId}`;

type Contender = Thread & { worktree: ThreadWorktree };

/**
 * Compare: the same task given to several agents, then one of them kept. A contender is a normal
 * thread in its own worktree, so everything a thread does still works on it: this service only
 * knows which threads go together, and the commit they all started from.
 */
export class CompareService {
  constructor(private readonly deps: { store: Store; turns: TurnRunner; threads: ThreadService; bus: EventBus }) {
    deps.bus.on("event", (e) => {
      if (e.type === "thread.deleted") this.forgetThread(e.projectId, e.threadId);
      else if (e.type === "project.deleted") deps.store.deleteSetting(settingKey(e.projectId));
    });
  }

  list(): Comparison[] {
    return this.deps.store.listProjects().flatMap((p) => this.ofProject(p.id));
  }

  async start(input: StartComparisonInput): Promise<Comparison> {
    const { store, turns, threads } = this.deps;
    const project = store.getProject(input.projectId);
    if (!project) throw new RpcError("not_found", "Project not found");
    if (!input.text.trim() && !input.attachments?.length) throw new RpcError("bad_request", "Empty message");
    return turns.gate.run(project.id, async () => {
      const from = await startPoint(project.path).catch((err: Error) => {
        throw new RpcError("bad_request", err.message);
      });
      const id = newId("cmp");
      const made: Thread[] = [];
      try {
        // One after the other: git locks the repository while it adds a worktree.
        for (const contender of input.contenders) {
          const thread = await threads.create({ ...contender, projectId: project.id, title: input.title, mode: input.mode, workspace: "worktree", from });
          made.push(thread);
          this.save({
            id,
            projectId: project.id,
            title: input.title,
            threadIds: made.map((t) => t.id),
            baseRef: from.ref,
            baseCommit: from.commit,
            keptThreadId: null,
            createdAt: made[0]!.createdAt,
          });
        }
      } catch (err) {
        await this.undo(project, made);
        throw err;
      }
      for (const thread of made) turns.send(thread.id, input.text, input.attachments, { design: input.design });
      return this.require(id).comparison;
    });
  }

  rename(comparisonId: string, title: string): Comparison {
    const { store, bus } = this.deps;
    const { comparison } = this.require(comparisonId);
    // Contenders carry the title of the task, unless one was renamed on its own.
    for (const id of comparison.threadIds) {
      const thread = store.getThread(id);
      if (thread?.title !== comparison.title) continue;
      bus.publish({ type: "thread.updated", thread: store.updateThread(id, { title, updatedAt: thread.updatedAt }) });
    }
    return this.save({ ...comparison, title });
  }

  /** What each contender changed since the start, committed or not. */
  async changes(comparisonId: string): Promise<ContenderChanges[]> {
    const { comparison, project } = this.require(comparisonId);
    return Promise.all(
      this.contenders(comparison).map(async ({ id, worktree }): Promise<ContenderChanges> => {
        if (await hasWorktree(worktree)) {
          const [files, status] = await Promise.all([changesSince(worktree.path, comparison.baseCommit), gitStatus(worktree.path)]);
          return { threadId: id, files, uncommitted: status.files.length };
        }
        if (!(await isBranch(project.path, worktree.branch))) return { threadId: id, files: null, uncommitted: 0 };
        return { threadId: id, files: await changesSince(project.path, comparison.baseCommit, `refs/heads/${worktree.branch}`), uncommitted: 0 };
      }),
    );
  }

  async diff(comparisonId: string, threadId: string, path: string, options?: { oldPath?: string; images?: boolean }): Promise<GitDiff> {
    const { comparison, project } = this.require(comparisonId);
    const { worktree } = this.contender(comparison, threadId);
    return (await hasWorktree(worktree))
      ? gitDiff(worktree.path, path, { ...options, since: comparison.baseCommit })
      : gitDiffBetween(project.path, path, comparison.baseCommit, `refs/heads/${worktree.branch}`, options);
  }

  /** Merges a contender into the base branch, its pending changes committed first unless it is archived. The others are left alone. */
  async keep(comparisonId: string, threadId: string, message: string): Promise<{ base: string; commits: number }> {
    const { turns } = this.deps;
    const { comparison, project } = this.require(comparisonId);
    const { worktree, archivedAt } = this.contender(comparison, threadId);
    if (turns.isRunning(threadId)) throw new RpcError("conflict", "Stop the agent first.");
    return turns.gate.run(project.id, async () => {
      // Before the commit: a project folder that is not ready changes nothing in the contender.
      await checkMergeTarget(project.path, worktree.baseRef);
      if ((await gitStatus(worktree.path)).files.length) {
        if (archivedAt) throw new RpcError("conflict", "This thread is archived");
        const cwd = await worktreeTop(project.path, worktree);
        await checkThreadBranch(cwd, worktree.branch);
        await gitCommit(cwd, message, undefined, { everything: true });
      }
      const merged = await gitMerge(project.path, worktree);
      this.save({ ...this.require(comparisonId).comparison, keptThreadId: threadId });
      return merged;
    });
  }

  /** Settles contenders. A worktree whose pending changes cannot go to its branch stays, and the answer says why. */
  async settle(comparisonId: string, threadIds: string[], removeWorktrees: boolean): Promise<WorktreeLeft[]> {
    const { threads } = this.deps;
    const { comparison } = this.require(comparisonId);
    const left: WorktreeLeft[] = [];
    const look = new NestedLook();
    for (const { id, worktree } of threadIds.map((t) => this.contender(comparison, t))) {
      await threads.settle(id, false);
      if (!removeWorktrees || !(await hasWorktree(worktree))) continue;
      await threads.settle(id, true, look).catch((err: unknown) => {
        if (!(err instanceof RpcError) || err.code !== "conflict") throw err;
        left.push({ threadId: id, reason: err.message });
      });
    }
    return left;
  }

  private ofProject(projectId: string): Comparison[] {
    return this.deps.store.getSetting<Comparison[]>(settingKey(projectId)) ?? [];
  }

  private require(comparisonId: string): { comparison: Comparison; project: Project } {
    for (const project of this.deps.store.listProjects()) {
      const comparison = this.ofProject(project.id).find((c) => c.id === comparisonId);
      if (comparison) return { comparison, project };
    }
    throw new RpcError("not_found", "Comparison not found");
  }

  private contenders(comparison: Comparison): Contender[] {
    return comparison.threadIds.map((id) => this.deps.store.getThread(id) as Contender);
  }

  private contender(comparison: Comparison, threadId: string): Contender {
    const thread = this.contenders(comparison).find((t) => t.id === threadId);
    if (!thread) throw new RpcError("not_found", "This thread is not part of the comparison");
    return thread;
  }

  private save(comparison: Comparison): Comparison {
    const others = this.ofProject(comparison.projectId).filter((c) => c.id !== comparison.id);
    this.deps.store.setSetting(settingKey(comparison.projectId), [comparison, ...others]);
    this.deps.bus.publish({ type: "compare.updated", comparison });
    return comparison;
  }

  /** A deleted thread leaves its comparison; one contender alone compares with nothing. */
  private forgetThread(projectId: string, threadId: string) {
    const { store, bus } = this.deps;
    const list = this.ofProject(projectId);
    const comparison = list.find((c) => c.threadIds.includes(threadId));
    if (!comparison) return;
    const threadIds = comparison.threadIds.filter((id) => id !== threadId);
    if (threadIds.length > 1) {
      this.save({ ...comparison, threadIds, keptThreadId: comparison.keptThreadId === threadId ? null : comparison.keptThreadId });
      return;
    }
    store.setSetting(settingKey(projectId), list.filter((c) => c !== comparison));
    bus.publish({ type: "compare.deleted", comparisonId: comparison.id, leftThreadId: threadIds[0]! });
  }

  /** A contender could not be created: the ones already made go, with their worktree and branch. */
  private async undo(project: Project, made: Thread[]) {
    const { store, bus } = this.deps;
    for (const thread of made) {
      await discardWorktree(project.path, thread.worktree!);
      store.deleteThread(thread.id);
      bus.publish({ type: "thread.deleted", threadId: thread.id, projectId: project.id });
    }
  }
}
