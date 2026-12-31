import type { GitFileChange, GitStatus } from "@yume/protocol";

interface Worktree {
  status: Pick<GitStatus, "revision" | "at" | "prefix" | "branch">;
  head?: string;
  baseHead?: string;
}

/** A list row can keep its identity while a different file is renamed to the same destination. */
export function reviewPatch(threadId: string, file: GitFileChange, committed: boolean, commit?: string, working?: Worktree) {
  const { path, oldPath, status, staged, additions, deletions } = file;
  const source = { threadId, path, oldPath, committed, commit };
  const { head, baseHead } = working ?? {};
  const tree = working?.status;
  const revision = committed ? [head, baseHead] : tree?.revision;
  const key = JSON.stringify([source, revision, tree?.branch, tree?.prefix, status, staged, additions, deletions]);
  // On older services only the regular poll tells us to refresh an otherwise identical file.
  const stable = commit || (committed ? head && baseHead : tree?.revision);
  return { key, source, poll: stable ? 0 : tree?.at ?? 0 };
}

export type PatchSource = ReturnType<typeof reviewPatch>["source"];
