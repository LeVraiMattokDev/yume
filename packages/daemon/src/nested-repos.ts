import { readdir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ThreadWorktree } from "@yume/protocol";
import { git, gitDirOf, GitError, hasWorktree, inside, unsaved } from "./git.ts";

/** Every folder under `root` that git may take for a repository of its own, as git writes paths, those it ignores included. Links are not followed. */
async function repositories(root: string): Promise<{ path: string; bare: boolean }[]> {
  const found: { path: string; bare: boolean }[] = [];
  for (let level = [root]; level.length; ) {
    const below = await Promise.all(
      level.map(async (dir) => {
        const entries = await readdir(dir, { withFileTypes: true });
        const has = (name: string) => entries.some((e) => e.name === name);
        const bare = !has(".git") && has("HEAD") && has("objects") && has("refs");
        if (dir !== root && (bare || has(".git"))) found.push({ path: relative(root, dir).split(sep).join("/"), bare });
        return entries.filter((e) => e.isDirectory() && e.name !== ".git").map((e) => join(dir, e.name));
      }),
    );
    level = below.flat();
  }
  // Read at the same time: they come in any order.
  return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The folder a remote leads to, null when it is not on this disk. */
async function folderOf(dir: string, url: string): Promise<string | null> {
  try {
    return await realpath(url.startsWith("file://") ? fileURLToPath(url) : resolve(dir, url));
  } catch {
    return null;
  }
}

/** What the remotes of a repository answer that they have now. One that does not answer, or that would go with the worktree, vouches for nothing. */
async function onRemotes(root: string, repo: string[], dir: string): Promise<Set<string>> {
  const names = (await git(dir, [...repo, "remote"])).stdout.split("\n").filter(Boolean);
  const answers = await Promise.all(
    names.map(async (name) => {
      const url = (await git(dir, [...repo, "remote", "get-url", name], { allowFail: true })).stdout.trim();
      const folder = await folderOf(dir, url);
      if (!url || (folder && inside(await realpath(root), folder))) return "";
      // From the worktree: the settings of a repository found there may name commands to run.
      const { code, stdout } = await git(root, ["ls-remote", "--", folder ?? url], { allowFail: true, env: { GCM_INTERACTIVE: "never" } });
      // What one that failed or was stopped had said until then is not an answer.
      return code === 0 ? stdout : "";
    }),
  );
  return new Set(answers.flatMap((answer) => answer.split("\n").map((line) => line.split("\t")[0]!)));
}

/** Whether a repository has commits that nothing outside of the worktree is known to have. A tag may never have been pushed: its remote is asked. */
async function holdsCommits(worktree: ThreadWorktree, repo: string[], path: string): Promise<boolean> {
  const dir = join(worktree.path, path);
  // The commit the project itself asks for, when it is a submodule.
  const asked = await git(worktree.path, ["rev-parse", "--verify", "--quiet", `${worktree.baseRef}:${path}`], { allowFail: true });
  const known = asked.code === 0 ? [asked.stdout.trim()] : [];
  const own = async () => {
    const input = known.map((commit) => `^${commit}\n`).join("");
    const found = await git(dir, [...repo, "rev-list", "--max-count=1", "--ignore-missing", "--all", "--not", "--remotes", "--stdin"], { allowFail: true, input });
    return found.code !== 0 || found.stdout.trim() !== "";
  };
  if (!(await own())) return false;
  const refs = await git(dir, [...repo, "for-each-ref", "--format=%(objectname)"], { allowFail: true });
  const remote = await onRemotes(worktree.path, repo, dir);
  known.push(...new Set(refs.stdout.split("\n").filter((ref) => remote.has(ref))));
  return own();
}

/** Whether git has every file of a folder on the branch of the worktree, as they are now. */
async function isSaved(worktree: ThreadWorktree, path: string): Promise<boolean> {
  const ask = (...args: string[]) => git(worktree.path, ["--literal-pathspecs", ...args, "--", path]).then((r) => r.stdout);
  return (await ask("ls-files")) !== "" && (await ask("status", "--porcelain", "--ignored")) === "";
}

/** Whether a repository in the worktree holds work that would go with it: commits no remote has, or changes git does not ignore. */
async function holdsWork(worktree: ThreadWorktree, ownGitDir: string, { path, bare }: { path: string; bare: boolean }): Promise<boolean> {
  const dir = join(worktree.path, path);
  // Git opens a bare repository only when it is named.
  const repo = bare ? ["--git-dir=."] : [];
  const at = await git(dir, [...repo, "rev-parse", "--absolute-git-dir", "--git-common-dir"], { allowFail: true });
  // A .git that leads nowhere has nothing left to lose. One that git will not open may.
  if (at.code !== 0) return !/not a git repository/i.test(at.stderr);
  const [gitDir, shared] = await Promise.all(at.stdout.trim().split(/\r?\n/).map((found) => realpath(resolve(dir, found))));
  // Not a repository after all: git went up to the worktree.
  if (gitDir === ownGitDir) return false;
  // One that keeps its commits elsewhere, such as another worktree of the project, does not lose them.
  const goes = inside(await realpath(worktree.path), shared!) || inside(ownGitDir, shared!);
  const commits = goes && (await holdsCommits(worktree, repo, path));
  // To git, the files of a bare one are like any others: the branch has those a project keeps for its tests.
  if (bare) return commits && !(await isSaved(worktree, path));
  if (commits) return true;
  const ignored = await git(worktree.path, ["check-ignore", "--quiet", "--", path], { allowFail: true });
  return ignored.code !== 0 && (await unsaved(dir)).length > 0;
}

/** Refuses a worktree that holds other repositories with work of their own: its branch would only keep a link to them. */
export async function refuseNestedWork(worktree: ThreadWorktree): Promise<void> {
  if (!(await hasWorktree(worktree))) return;
  const ownGitDir = await realpath(await gitDirOf(worktree.path));
  const names: string[] = [];
  for (const found of await repositories(worktree.path)) {
    if (await holdsWork(worktree, ownGitDir, found)) names.push(found.path);
  }
  if (!names.length) return;
  throw new GitError(
    `The worktree of this thread (${worktree.path}) holds another git repository with work that Yume finds nowhere else: ${names.join(", ")}. The branch of the thread cannot keep it, so nothing was removed. Push that work or move the repository out of the worktree, then try again. You can also archive the thread without removing its worktree.`,
  );
}
