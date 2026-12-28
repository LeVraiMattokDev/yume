import { readdir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { ThreadWorktree } from "@yume/protocol";
import { git, GitError, hasWorktree, inside, unsaved } from "./git.ts";

/** Every folder under `root` with a `.git` of its own, as git writes paths, those it ignores included. Links are not followed. */
async function foldersWithGit(root: string): Promise<string[]> {
  const found: string[] = [];
  for (let level = [root]; level.length; ) {
    const below = await Promise.all(
      level.map(async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true });
        if (dir !== root && entries.some((e) => e.name === ".git")) found.push(relative(root, dir).split(sep).join("/"));
        return entries.filter((e) => e.isDirectory() && e.name !== ".git").map((e) => join(dir, e.name));
      }),
    );
    level = below.flat();
  }
  // Read at the same time: they come in any order.
  return found.sort();
}

/** Whether a repository in the worktree holds work that would go with it: commits no remote has, or changes git does not ignore. */
async function holdsWork(worktree: ThreadWorktree, ownGitDir: string, path: string): Promise<boolean> {
  const dir = join(worktree.path, path);
  const at = await git(dir, ["rev-parse", "--absolute-git-dir", "--git-common-dir"], { allowFail: true });
  // A .git that leads nowhere has nothing left to lose. One that git will not open may.
  if (at.code !== 0) return !/not a git repository/i.test(at.stderr);
  const [gitDir, shared] = await Promise.all(at.stdout.trim().split(/\r?\n/).map((found) => realpath(resolve(dir, found))));
  // Not a repository after all: git went up to the worktree.
  if (gitDir === ownGitDir) return false;
  // One that keeps its commits elsewhere, such as another worktree of the project, does not lose them.
  if (inside(await realpath(worktree.path), shared!) || inside(ownGitDir, shared!)) {
    // The commit the project itself asks for, when it is a submodule.
    const asked = await git(worktree.path, ["rev-parse", "--verify", "--quiet", `${worktree.baseRef}:${path}`], { allowFail: true });
    const known = ["--not", "--remotes", ...(asked.code === 0 ? [asked.stdout.trim()] : [])];
    // A clone of a tag has no branch: its tags came from the remote.
    const cloned = (await git(dir, ["remote"])).stdout.trim() !== "";
    const own = await Promise.all(
      [["--branches", "refs/stash", ...known], ["HEAD", ...known, ...(cloned ? ["--tags"] : [])]].map((revs) =>
        git(dir, ["rev-list", "--max-count=1", "--ignore-missing", ...revs], { allowFail: true }),
      ),
    );
    if (own.some((r) => r.code !== 0 || r.stdout.trim())) return true;
  }
  const ignored = await git(worktree.path, ["check-ignore", "--quiet", "--", path], { allowFail: true });
  return ignored.code !== 0 && (await unsaved(dir)).length > 0;
}

/** Refuses a worktree that holds other repositories with work of their own: its branch would only keep a link to them. */
export async function refuseNestedWork(worktree: ThreadWorktree): Promise<void> {
  if (!(await hasWorktree(worktree))) return;
  const ownGitDir = await realpath((await git(worktree.path, ["rev-parse", "--absolute-git-dir"])).stdout.trim());
  const names: string[] = [];
  for (const path of await foldersWithGit(worktree.path)) {
    if (await holdsWork(worktree, ownGitDir, path)) names.push(path);
  }
  if (!names.length) return;
  throw new GitError(
    `The worktree of this thread (${worktree.path}) holds another git repository with work that is nowhere else: ${names.join(", ")}. The branch of the thread cannot keep it, so nothing was removed. Push that work or move the repository out of the worktree, then try again. You can also archive the thread without removing its worktree.`,
  );
}
