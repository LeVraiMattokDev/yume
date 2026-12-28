import { readdir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ThreadWorktree } from "@yume/protocol";
import { git, gitDirOf, GitError, hasWorktree, inside, unsaved } from "./git.ts";

/** Time to look into all the worktrees one request removes. The apps wait 150 s for its answer, and git has to save and delete too. */
const LOOK_MS = 60_000;
/** Repositories looked into at the same time: most of that time goes to waiting for remotes. */
const AT_ONCE = 8;

/** The time one request has to look for nested repositories. */
export class NestedLook {
  private until = 0;
  constructor(private ms = LOOK_MS) {}

  /** Only the time spent in here counts: saving the changes takes nothing from it. */
  async during<T>(work: () => Promise<T>): Promise<T> {
    this.until = Date.now() + this.ms;
    try {
      return await work();
    } finally {
      this.ms = Math.max(0, this.until - Date.now());
    }
  }

  get over(): boolean {
    return Date.now() >= this.until;
  }

  /** How long the next step may take. Throws when no time is left. */
  timeout(most = 20_000): number {
    if (this.over) throw new GitError("No time left to look for other git repositories.");
    return Math.min(most, this.until - Date.now());
  }

  async git(cwd: string, args: string[], opts: { allowFail?: boolean; timeoutMs?: number; env?: Record<string, string>; input?: string } = {}) {
    return git(cwd, args, { ...opts, timeoutMs: this.timeout(opts.timeoutMs) });
  }
}

/** Every folder under `root` that git may take for a repository of its own, as git writes paths, those it ignores included. Links are not followed. */
async function repositories(look: NestedLook, root: string): Promise<{ path: string; bare: boolean }[]> {
  const found: { path: string; bare: boolean }[] = [];
  for (let level = [root]; level.length; ) {
    const below = await Promise.all(
      level.map(async (dir) => {
        look.timeout();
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
async function onRemotes(look: NestedLook, root: string, repo: string[], dir: string): Promise<Set<string>> {
  const names = (await look.git(dir, [...repo, "remote"])).stdout.split("\n").filter(Boolean);
  const answers = await Promise.all(
    names.map(async (name) => {
      const url = (await look.git(dir, [...repo, "remote", "get-url", name], { allowFail: true })).stdout.trim();
      const folder = await folderOf(dir, url);
      if (!url || (folder && inside(await realpath(root), folder))) return "";
      // From the worktree: the settings of a repository found there may name commands to run.
      const { code, stdout } = await look.git(root, ["ls-remote", "--", folder ?? url], { allowFail: true, env: { GCM_INTERACTIVE: "never" } });
      // What one that failed or was stopped had said until then is not an answer.
      return code === 0 ? stdout : "";
    }),
  );
  return new Set(answers.flatMap((answer) => answer.split("\n").map((line) => line.split("\t")[0]!)));
}

/** Whether a repository has commits that nothing outside of the worktree is known to have. A tag may never have been pushed: its remote is asked. */
async function holdsCommits(look: NestedLook, worktree: ThreadWorktree, repo: string[], path: string): Promise<boolean> {
  const dir = join(worktree.path, path);
  // The commit the project itself asks for, when it is a submodule.
  const asked = await look.git(worktree.path, ["rev-parse", "--verify", "--quiet", `${worktree.baseRef}:${path}`], { allowFail: true });
  const known = asked.code === 0 ? [asked.stdout.trim()] : [];
  const own = async () => {
    const input = known.map((commit) => `^${commit}\n`).join("");
    const found = await look.git(dir, [...repo, "rev-list", "--max-count=1", "--ignore-missing", "--all", "--not", "--remotes", "--stdin"], { allowFail: true, input });
    return found.code !== 0 || found.stdout.trim() !== "";
  };
  if (!(await own())) return false;
  const refs = await look.git(dir, [...repo, "for-each-ref", "--format=%(objectname)"], { allowFail: true });
  const remote = await onRemotes(look, worktree.path, repo, dir);
  known.push(...new Set(refs.stdout.split("\n").filter((ref) => remote.has(ref))));
  return own();
}

/** Whether git has every file of a folder on the branch of the worktree, as they are now. */
async function isSaved(look: NestedLook, worktree: ThreadWorktree, path: string): Promise<boolean> {
  const ask = (...args: string[]) => look.git(worktree.path, ["--literal-pathspecs", ...args, "--", path]).then((r) => r.stdout);
  return (await ask("ls-files")) !== "" && (await ask("status", "--porcelain", "--ignored")) === "";
}

/** Whether a repository in the worktree holds work that would go with it: commits no remote has, or changes git does not ignore. */
async function holdsWork(look: NestedLook, worktree: ThreadWorktree, ownGitDir: string, { path, bare }: { path: string; bare: boolean }): Promise<boolean> {
  const dir = join(worktree.path, path);
  // Git opens a bare repository only when it is named.
  const options = bare ? ["--git-dir=."] : [];
  const at = await look.git(dir, [...options, "rev-parse", "--absolute-git-dir", "--git-common-dir"], { allowFail: true });
  // A .git that leads nowhere has nothing left to lose. One that git will not open may.
  if (at.code !== 0) return !/not a git repository/i.test(at.stderr);
  const [gitDir, shared] = await Promise.all(at.stdout.trim().split(/\r?\n/).map((found) => realpath(resolve(dir, found))));
  // Not a repository after all: git went up to the worktree.
  if (gitDir === ownGitDir) return false;
  // One that keeps its commits elsewhere, such as another worktree of the project, does not lose them.
  const goes = inside(await realpath(worktree.path), shared!) || inside(ownGitDir, shared!);
  const commits = goes && (await holdsCommits(look, worktree, options, path));
  // To git, the files of a bare one are like any others: the branch has those a project keeps for its tests.
  if (bare) return commits && !(await isSaved(look, worktree, path));
  if (commits) return true;
  const ignored = await look.git(worktree.path, ["check-ignore", "--quiet", "--", path], { allowFail: true });
  return ignored.code !== 0 && (await unsaved(dir, look.timeout())).length > 0;
}

/** The names of those that hold work. One there was no time to look into counts. */
async function withWork<T>(look: NestedLook, repos: T[], nameOf: (repo: T) => string, holds: (repo: T) => Promise<boolean>): Promise<string[]> {
  const held: boolean[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < repos.length; i = next++) {
      held[i] = await holds(repos[i]!).catch((err: unknown) => {
        if (!look.over) throw err;
        return true;
      });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return repos.filter((_, i) => held[i]).map(nameOf);
}

/** The repositories in a worktree that hold work of their own. */
async function nestedWork(look: NestedLook, worktree: ThreadWorktree): Promise<string[]> {
  const ownGitDir = await realpath(await gitDirOf(worktree.path));
  return withWork(look, await repositories(look, worktree.path), (repo) => repo.path, (repo) => holdsWork(look, worktree, ownGitDir, repo));
}

/** Refuses a worktree that holds other repositories with work of their own, or that there was no time to look into: its branch would only keep a link to them. */
export async function refuseNestedWork(worktree: ThreadWorktree, look = new NestedLook()): Promise<void> {
  if (!(await hasWorktree(worktree))) return;
  await look.during(async () => {
    const names = await nestedWork(look, worktree).catch((err: unknown) => {
      if (!look.over) throw err;
      return null;
    });
    if (names && !names.length) return;
    if (look.over) {
      throw new GitError(
        `Yume had no time left to look into the other git repositories in the worktree of this thread (${worktree.path})${names ? `: ${names.join(", ")}` : ""}. A remote may be slow to answer. Nothing was removed. Try again later, or archive the thread without removing its worktree.`,
      );
    }
    throw new GitError(
      `The worktree of this thread (${worktree.path}) holds another git repository with work that Yume finds nowhere else: ${names!.join(", ")}. The branch of the thread cannot keep it, so nothing was removed. Push that work or move the repository out of the worktree, then try again. You can also archive the thread without removing its worktree.`,
    );
  });
}
