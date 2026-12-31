import type { GitDiff, GitFileChange, GitStatus, RpcResult, Thread } from "@yume/protocol";
import type { call } from "../state/store.ts";

type Branch = RpcResult<"git.branch">;
export interface Review {
  status: GitStatus;
  branch: Branch | null;
  branchError?: string;
}

export type GitAction =
  | { name: "commit"; message: string }
  | { name: "discard"; file: GitFileChange; preview: GitDiff }
  | { name: "merge" }
  | { name: "pr" };

/** A new edit belongs to the next commit, even if the user retyped the same words. */
export function afterCommit(current: { text: string }, sent: { text: string }) {
  return current === sent ? { text: "" } : current;
}

export function reviewTarget(thread?: Pick<Thread, "id" | "cwd" | "projectId" | "worktree" | "archivedAt">) {
  if (!thread) return;
  const { id, cwd, projectId, worktree, archivedAt } = thread;
  return JSON.stringify([id, cwd, projectId, worktree, archivedAt]);
}

/** One focused visit to a thread on a single connection. Native confirmation dialogs can outlive it. */
export class GitReview {
  busy = false;
  private request = 0;
  private shown?: Review;

  constructor(
    private readonly threadId: string,
    private readonly worktreeBranch: string | undefined,
    private readonly rpc: typeof call,
    readonly current: () => boolean,
  ) {}

  invalidate() {
    this.request++;
    this.shown = undefined;
  }

  showing(review: Review) {
    return this.current() && this.shown === review;
  }

  async preview(review: Review, file: GitFileChange, committed: boolean) {
    if (!this.showing(review)) return;
    try {
      const diff = await this.rpc("git.diff", { threadId: this.threadId, path: file.path, oldPath: file.oldPath, committed });
      if (this.showing(review)) return diff;
    } catch (error) {
      if (this.showing(review)) throw error;
    }
  }

  async read(): Promise<Review | undefined> {
    if (!this.current()) return;
    this.invalidate();
    const request = this.request;
    const current = () => this.current() && this.request === request;
    try {
      const review = await this.snapshot(!!this.worktreeBranch);
      if (!current()) return;
      this.shown = review;
      return review;
    } catch (error) {
      if (current()) throw error;
    }
  }

  private async snapshot(withBranch: boolean): Promise<Review> {
    const threadId = this.threadId;
    let branchError: string | undefined;
    const [status, branch] = await Promise.all([
      this.rpc("git.status", { threadId }),
      withBranch ? this.rpc("git.branch", { threadId }).catch((e) => {
        branchError = e instanceof Error ? e.message : String(e);
        return null;
      }) : null,
    ]);
    return { status, branch, branchError };
  }

  private allows({ status, branch }: Review, action: GitAction) {
    if (!status.isRepo || status.missing || status.refusal) return false;
    if (this.worktreeBranch && status.branch !== this.worktreeBranch) return false;
    if (action.name === "commit") return !!status.files.length && !!action.message.trim();
    if (action.name === "discard") return status.files.includes(action.file) && action.preview.path === action.file.path;
    return !!branch && branch.ahead > 0 && branch.branch === status.branch && !status.files.length;
  }

  async run(review: Review, action: GitAction, changed: string) {
    if (!this.current() || this.busy) return;
    if (this.shown !== review || !this.allows(review, action)) throw new Error(changed);
    const { status, branch } = review;
    const onBranch = action.name === "merge" || action.name === "pr";

    this.busy = true;
    try {
      const guarded = onBranch ? branch?.head && (action.name === "pr" || branch.baseHead) : status.revision;
      if (!guarded) {
        // Recheck the metadata older daemons provide. The read timestamp always changes.
        const fresh = await this.snapshot(onBranch);
        if (!this.current()) return;
        if (this.shown !== review || JSON.stringify({ ...status, at: 0 }) !== JSON.stringify({ ...fresh.status, at: 0 }) ||
            (onBranch && JSON.stringify(branch) !== JSON.stringify(fresh.branch))) throw new Error(changed);
        // Two edits can have the same line counts. A discard always starts from an open preview.
        if (action.name === "discard") {
          const diff = await this.preview(review, action.file, false);
          if (!this.current()) return;
          const seen = action.preview;
          if (this.shown !== review || !diff || diff.path !== seen.path || diff.diff !== seen.diff || diff.beforeCommit !== seen.beforeCommit ||
              diff.binary !== seen.binary || diff.truncated !== seen.truncated) throw new Error(changed);
        }
      }
      this.invalidate();
      const outcome = await this.write(review, action);
      // The write itself may already have emitted git.changed. Only the visit must still be current.
      if (this.current()) return outcome;
    } catch (error) {
      if (this.current()) throw error;
    } finally {
      this.busy = false;
    }
  }

  private async write({ status, branch }: Review, action: GitAction) {
    const threadId = this.threadId;
    const { name } = action;
    const expectedRevision = status.revision;
    switch (name) {
      case "commit":
        return { name, ...await this.rpc("git.commit", { threadId, message: action.message.trim(), expectedRevision }, 120_000) } as const;
      case "discard":
        return { name, ...await this.rpc("git.discard", { threadId, path: action.file.path, expectedRevision }) } as const;
      case "merge": {
        const expected = branch?.head && branch.baseHead ? { head: branch.head, baseHead: branch.baseHead } : undefined;
        return { name, ...await this.rpc("git.merge", { threadId, expected }, 120_000) } as const;
      }
      case "pr":
        return { name, ...await this.rpc("git.pullRequest", { threadId, expectedHead: branch?.head }, 180_000) } as const;
    }
  }
}
