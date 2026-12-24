import { randomBytes } from "node:crypto";
import { copyFileSync, lstatSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setImmediate as pause } from "node:timers/promises";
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

/** Runs `fn` with an empty throwaway index, removed afterwards. */
async function withTempIndex<T>(fn: (env: { GIT_INDEX_FILE: string }) => Promise<T>): Promise<T> {
  const file = join(tmpdir(), `yume-index-${randomBytes(6).toString("hex")}`);
  try {
    return await fn({ GIT_INDEX_FILE: file });
  } finally {
    rmSync(file, { force: true });
  }
}

/** Copies the stat cache, so that only the files Git sees as changed are read. */
async function copyIndex(worktree: string, env: { GIT_INDEX_FILE: string }): Promise<void> {
  const own = resolve(worktree, (await git(worktree, ["rev-parse", "--git-path", "index"])).stdout.trim());
  try {
    // Git reads again what changed as late as its index: the copy must not look newer.
    const { mtimeMs } = statSync(own);
    copyFileSync(own, env.GIT_INDEX_FILE);
    const at = Math.floor(mtimeMs) / 1000;
    utimesSync(env.GIT_INDEX_FILE, at, at);
  } catch {
    rmSync(env.GIT_INDEX_FILE, { force: true });
    if (await hasHead(worktree)) await git(worktree, ["read-tree", "HEAD"], { env });
  }
}

async function hasHead(cwd: string): Promise<boolean> {
  return (await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true })).code === 0;
}

const listZ = (out: string) => new Set(out.split("\0").filter(Boolean));

/** The user's assume-unchanged flags must not hide edits from a checkpoint. */
async function clearAssumed(worktree: string, env: Record<string, string>): Promise<void> {
  const listed = await git(worktree, ["ls-files", "-v", "-z"], { env });
  const assumed = [...listZ(listed.stdout)].filter((entry) => /^[a-z] /.test(entry)).map((entry) => entry.slice(2));
  if (assumed.length) {
    await git(worktree, ["update-index", "--no-assume-unchanged", "-z", "--stdin"], { env, input: assumed.join("\0") + "\0" });
  }
}

/** Saves the worktree's files under `ref`. Returns the checkpoint commit. */
export async function takeCheckpoint(worktree: string, ref: string): Promise<string> {
  return withTempIndex(async (env) => {
    await copyIndex(worktree, env);
    await clearAssumed(worktree, env);
    const added = await git(worktree, ["-c", "core.ignoreStat=false", "add", "--all", "--ignore-errors", "--", "."], { env, timeoutMs: 60_000, allowFail: true });
    if (added.code > 1) throw new GitError(added.stderr.trim());
    const unread = added.code === 1 ? await stillDiffers(worktree, env) : [];
    const tree = (await git(worktree, ["write-tree"], { env })).stdout.trim();
    const parent = (await hasHead(worktree)) ? ["-p", "HEAD"] : [];
    // Git goes through the junctions of Windows. Elsewhere it saves a link as a link.
    const paths = process.platform === "win32" ? [...(await savedPaths(worktree, tree)), ...unread] : [];
    const links = [...(await linksOver(realpathSync(worktree), paths)).keys()];
    const input = `Yume checkpoint\n\n${unread.length || links.length ? JSON.stringify({ unread, links }) : ""}`;
    const commit = (await git(worktree, ["commit-tree", tree, ...parent, "-F", "-"], { env: IDENTITY, input })).stdout.trim();
    await git(worktree, ["update-ref", ref, commit]);
    return commit;
  });
}

const savedPaths = async (cwd: string, tree: string) => listZ((await git(cwd, ["ls-tree", "-r", "-z", "--name-only", tree])).stdout);

/** What `git add` had to leave: files in use, or without the right to read them, names Windows keeps for devices ("nul"), repositories with no commit yet. */
async function stillDiffers(worktree: string, env: Record<string, string>): Promise<string[]> {
  const changed = await git(worktree, ["diff-files", "--name-only", "-z"], { env });
  const others = await git(worktree, ["ls-files", "--others", "--exclude-standard", "-z"], { env });
  return [...listZ(changed.stdout + others.stdout)];
}

/** The paths Git could not save, and junctions it may have traversed when saving the tree. */
async function checkpointPaths(top: string, ref: string) {
  const [, , list] = (await git(top, ["cat-file", "commit", ref])).stdout.split("\n\n");
  const paths = list?.trim() ? JSON.parse(list) as string[] | { unread: string[]; links: string[] } : [];
  // Older checkpoints recorded only unread files.
  return Array.isArray(paths) ? { unread: new Set(paths), links: new Set<string>() } : { unread: new Set(paths.unread), links: new Set(paths.links) };
}

/** The folders a path of git goes through, from the top. */
const foldersOf = (path: string) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"));

/** Checks parents from the root so lstat never looks through a link. Cache only while the tree is untouched. */
function linkedParents(root: string, cache = new Map<string, boolean>()) {
  return (path: string) => foldersOf(path).find((folder) => {
    const cached = cache.get(folder);
    if (cached !== undefined) return cached;
    let linked: boolean;
    try {
      linked = lstatSync(join(root, folder)).isSymbolicLink();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      linked = false;
    }
    cache.set(folder, linked);
    return linked;
  });
}

/** The links these paths go through, each with the first path behind it. */
async function linksOver(root: string, paths: string[]): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  const linkTo = linkedParents(root);
  for (const [i, path] of paths.entries()) {
    // A large project has thousands of folders: the other threads go on meanwhile.
    if (i % 500 === 499) await pause();
    const link = linkTo(path);
    if (link && !links.has(link)) links.set(link, path);
  }
  return links;
}

/**
 * Puts the worktree's files back as they were in the checkpoint: files created since then removed
 * (ignored files stay), changed ones rewritten. HEAD does not move; the index is reset to HEAD,
 * so Changes shows the restored state against the branch.
 */
export async function restoreCheckpoint(worktree: string, ref: string): Promise<void> {
  const top = (await git(worktree, ["rev-parse", "--show-toplevel"])).stdout.trim();
  const { unread, links } = await checkpointPaths(top, ref);
  const saved = await savedPaths(top, ref);
  const tracked = listZ((await git(top, ["ls-files", "-z"])).stdout);
  const untracked = listZ((await git(top, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout);

  const root = realpathSync(top);
  const known = new Set([...links, ...[...saved].flatMap((path) => [path, ...foldersOf(path)])]);
  const now = await linksOver(root, [...saved, ...unread, ...[...links].map((link) => `${link}/`)]);
  for (const [link, path] of now) {
    if (!links.has(link)) throw new GitError(`Cannot restore ${path} through the link ${link}. Move the link aside and retry the rewind.`);
  }
  for (const link of links) {
    if (!now.has(link)) throw new GitError(`Cannot restore the checkpoint because the link ${link} is missing or has been replaced.`);
  }
  // First, so that a file renamed by its case alone is not removed under its old name.
  for (const path of new Set([...tracked, ...untracked])) {
    if (saved.has(path) || unread.has(path)) continue;
    const link = linkedParents(root)(path);
    // The link itself goes, unless it was there before.
    if (link && known.has(link)) continue;
    try {
      unlinkSync(join(root, link ?? path));
      for (const folder of foldersOf(link ?? path).reverse()) if (!known.has(folder)) rmdirSync(join(root, folder));
    } catch {
      // Already gone (a deleted tracked file, a link removed just before), or a folder that holds something else.
    }
  }
  await withTempIndex(async (env) => {
    // The saved tree, over what the index knows of the files: those that did not change are not read,
    // and those left out of a sparse checkout stay out.
    await copyIndex(top, env);
    await clearAssumed(top, env);
    await git(top, ["read-tree", "-i", "--reset", ref], { env });
    await git(top, ["-c", "core.ignoreStat=false", "update-index", "-q", "--refresh"], { env, allowFail: true, timeoutMs: 60_000 });
    // Only what changed: the others may be open elsewhere, and a build would take them for new.
    const changed = listZ((await git(top, ["diff-files", "--name-only", "-z"], { env })).stdout);
    const linkTo = linkedParents(root);
    const input = [...changed].filter((path) => {
      if (unread.has(path)) return false;
      const link = linkTo(path);
      if (link && !links.has(link)) throw new GitError(`Cannot restore ${path} through the link ${link}. Move the link aside and retry the rewind.`);
      return !link;
    }).join("\0");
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
