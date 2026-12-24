import { randomBytes } from "node:crypto";
import { lstatSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./git.ts";

/**
 * Checkpoints: the files of a thread's worktree just before a turn, kept as a commit under
 * `refs/yume/checkpoints/<thread>/<turn>`. Taking one never touches HEAD, the index or the files:
 * it goes through a throwaway index. Rewinding to a message can put the files back as they were.
 * Ignored files are left out, as git leaves them out.
 */

/** Author of checkpoint commits: works without a git identity configured. */
const IDENTITY = {
  GIT_AUTHOR_NAME: "Yume",
  GIT_AUTHOR_EMAIL: "checkpoint@yume.local",
  GIT_COMMITTER_NAME: "Yume",
  GIT_COMMITTER_EMAIL: "checkpoint@yume.local",
};

export function checkpointRef(threadId: string, turnId: string): string {
  return `refs/yume/checkpoints/${threadId}/${turnId}`;
}

/** Runs `fn` with a throwaway index file, removed afterwards. */
async function withTempIndex<T>(fn: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const file = join(tmpdir(), `yume-index-${randomBytes(6).toString("hex")}`);
  try {
    return await fn({ GIT_INDEX_FILE: file });
  } finally {
    rmSync(file, { force: true });
  }
}

async function hasHead(cwd: string): Promise<boolean> {
  return (await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true })).code === 0;
}

/** Saves the worktree's files under `ref`. Returns the checkpoint commit. */
export async function takeCheckpoint(worktree: string, ref: string): Promise<string> {
  const head = await hasHead(worktree);
  return withTempIndex(async (env) => {
    // Starting from HEAD keeps `add` fast: only changed files are hashed.
    if (head) await git(worktree, ["read-tree", "HEAD"], { env });
    await git(worktree, ["add", "--all", "--", "."], { env, timeoutMs: 60_000 });
    const tree = (await git(worktree, ["write-tree"], { env })).stdout.trim();
    const commit = (await git(worktree, ["commit-tree", tree, ...(head ? ["-p", "HEAD"] : []), "-m", "Yume checkpoint"], { env: IDENTITY })).stdout.trim();
    await git(worktree, ["update-ref", ref, commit]);
    return commit;
  });
}

/** The folders a path of git goes through, from the top. */
const foldersOf = (path: string) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"));

/**
 * Puts the worktree's files back as they were in the checkpoint: changed files rewritten, files
 * created since then removed (ignored files stay). HEAD does not move; the index is reset to HEAD,
 * so Changes shows the restored state against the branch.
 */
export async function restoreCheckpoint(worktree: string, ref: string): Promise<void> {
  const top = (await git(worktree, ["rev-parse", "--show-toplevel"])).stdout.trim();
  const listZ = (out: string) => new Set(out.split("\0").filter(Boolean));
  const saved = listZ((await git(top, ["ls-tree", "-r", "-z", "--name-only", ref])).stdout);
  const tracked = listZ((await git(top, ["ls-files", "-z"])).stdout);
  const untracked = listZ((await git(top, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout);

  await withTempIndex(async (env) => {
    await git(top, ["read-tree", ref], { env });
    await git(top, ["checkout-index", "--all", "--force"], { env, timeoutMs: 60_000 });
  });
  const root = realpathSync(top);
  const known = new Set([...saved].flatMap((path) => [path, ...foldersOf(path)]));
  for (const path of new Set([...tracked, ...untracked])) {
    if (saved.has(path)) continue;
    try {
      // Behind a linked folder it is a file of somewhere else: the link goes, unless it was there before.
      // On Windows git lists what is behind a junction, never the junction itself.
      const link = foldersOf(path).find((folder) => lstatSync(join(root, folder)).isSymbolicLink());
      if (!link || !known.has(link)) unlinkSync(join(root, link ?? path));
    } catch {
      // Already gone (a deleted tracked file, a link removed just before): nothing to remove.
    }
  }
  if (await hasHead(top)) await git(top, ["reset", "--quiet"], { allowFail: true });
}

export async function hasCheckpoint(worktree: string, ref: string): Promise<boolean> {
  return (await git(worktree, ["rev-parse", "--verify", "--quiet", ref], { allowFail: true })).code === 0;
}

/** Forgets checkpoints (rewound turns, deleted thread). Missing refs are fine. */
export async function dropCheckpoints(worktree: string, refs: string[]): Promise<void> {
  for (const ref of refs) await git(worktree, ["update-ref", "-d", ref], { allowFail: true });
}
