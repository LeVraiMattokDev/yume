import { randomBytes } from "node:crypto";
import { copyFileSync, lstatSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { git, GitError } from "./git.ts";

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

/**
 * Runs `fn` with a throwaway index, removed afterwards. It starts as a copy of the worktree's own, which
 * knows the files it has seen: only those changed since are read, not the whole repository.
 */
async function withTempIndex<T>(worktree: string, fn: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const own = resolve(worktree, (await git(worktree, ["rev-parse", "--git-path", "index"])).stdout.trim());
  const file = join(tmpdir(), `yume-index-${randomBytes(6).toString("hex")}`);
  const env = { GIT_INDEX_FILE: file };
  try {
    try {
      // Git reads again what changed as late as its index: the copy must not look newer.
      const { mtimeMs } = statSync(own);
      copyFileSync(own, file);
      const at = Math.floor(mtimeMs) / 1000;
      utimesSync(file, at, at);
    } catch {
      rmSync(file, { force: true });
      if (await hasHead(worktree)) await git(worktree, ["read-tree", "HEAD"], { env });
    }
    return await fn(env);
  } finally {
    rmSync(file, { force: true });
  }
}

async function hasHead(cwd: string): Promise<boolean> {
  return (await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true })).code === 0;
}

const listZ = (out: string) => new Set(out.split("\0").filter(Boolean));

/** Saves the worktree's files under `ref`. Returns the checkpoint commit. */
export async function takeCheckpoint(worktree: string, ref: string): Promise<string> {
  return withTempIndex(worktree, async (env) => {
    const added = await git(worktree, ["add", "--all", "--ignore-errors", "--", "."], { env, timeoutMs: 60_000, allowFail: true });
    if (added.code > 1) throw new GitError(added.stderr.trim());
    const unread = added.code === 1 ? await stillDiffers(worktree, env) : [];
    const tree = (await git(worktree, ["write-tree"], { env })).stdout.trim();
    const parent = (await hasHead(worktree)) ? ["-p", "HEAD"] : [];
    const input = `Yume checkpoint\n\n${unread.length ? JSON.stringify(unread) : ""}`;
    const commit = (await git(worktree, ["commit-tree", tree, ...parent, "-F", "-"], { env: IDENTITY, input })).stdout.trim();
    await git(worktree, ["update-ref", ref, commit]);
    return commit;
  });
}

/** What `git add` had to leave: files in use, or without the right to read them, names Windows keeps for devices ("nul"), repositories with no commit yet. */
async function stillDiffers(worktree: string, env: Record<string, string>): Promise<string[]> {
  const changed = await git(worktree, ["diff-files", "--name-only", "-z"], { env });
  const others = await git(worktree, ["ls-files", "--others", "--exclude-standard", "-z"], { env });
  return [...listZ(changed.stdout + others.stdout)];
}

/** Files of the worktree a checkpoint could not read: it does not know what they held. */
async function unreadIn(top: string, ref: string): Promise<Set<string>> {
  const [, , list] = (await git(top, ["cat-file", "commit", ref])).stdout.split("\n\n");
  return new Set(list?.trim() ? (JSON.parse(list) as string[]) : []);
}

/** The folders a path of git goes through, from the top. */
const foldersOf = (path: string) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"));

/**
 * Puts the worktree's files back as they were in the checkpoint: files created since then removed
 * (ignored files stay), changed ones rewritten. HEAD does not move; the index is reset to HEAD,
 * so Changes shows the restored state against the branch.
 */
export async function restoreCheckpoint(worktree: string, ref: string): Promise<void> {
  const top = (await git(worktree, ["rev-parse", "--show-toplevel"])).stdout.trim();
  const unread = await unreadIn(top, ref);
  const saved = listZ((await git(top, ["ls-tree", "-r", "-z", "--name-only", ref])).stdout);
  const tracked = listZ((await git(top, ["ls-files", "-z"])).stdout);
  const untracked = listZ((await git(top, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout);

  const root = realpathSync(top);
  const known = new Set([...saved].flatMap((path) => [path, ...foldersOf(path)]));
  // On Windows git goes through a junction, and lists what is behind as files of the worktree: they are not.
  const linkTo = (path: string) =>
    foldersOf(path).find((folder) => {
      try {
        return lstatSync(join(root, folder)).isSymbolicLink();
      } catch {
        return false;
      }
    });
  // First, so that a file renamed by its case alone is not removed under its old name.
  for (const path of new Set([...tracked, ...untracked])) {
    if (saved.has(path) || unread.has(path)) continue;
    const link = linkTo(path);
    // The link itself goes, unless it was there before.
    if (link && known.has(link)) continue;
    try {
      unlinkSync(join(root, link ?? path));
      for (const folder of foldersOf(link ?? path).reverse()) if (!known.has(folder)) rmdirSync(join(root, folder));
    } catch {
      // Already gone (a deleted tracked file, a link removed just before), or a folder that holds something else.
    }
  }
  await withTempIndex(worktree, async (env) => {
    await git(top, ["read-tree", "--reset", ref], { env });
    await git(top, ["update-index", "-q", "--refresh"], { env, allowFail: true, timeoutMs: 60_000 });
    // Only what changed: the others may be open elsewhere, and a build would take them for new.
    const changed = listZ((await git(top, ["diff-files", "--name-only", "-z"], { env })).stdout);
    const input = [...changed].filter((path) => !unread.has(path) && !linkTo(path)).join("\0");
    if (input) await git(top, ["checkout-index", "--force", "-z", "--stdin"], { env, input, timeoutMs: 60_000 });
  });
  if (await hasHead(top)) await git(top, ["reset", "--quiet"], { allowFail: true });
}

export async function hasCheckpoint(worktree: string, ref: string): Promise<boolean> {
  return (await git(worktree, ["rev-parse", "--verify", "--quiet", ref], { allowFail: true })).code === 0;
}

/** Forgets checkpoints (rewound turns, deleted thread). Missing refs are fine. */
export async function dropCheckpoints(worktree: string, refs: string[]): Promise<void> {
  for (const ref of refs) await git(worktree, ["update-ref", "-d", ref], { allowFail: true });
}
