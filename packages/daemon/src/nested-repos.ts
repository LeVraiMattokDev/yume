import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readlink, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ThreadWorktree } from "@yume/protocol";
import { git, gitDirOf, GitError, hasWorktree, inside, unsaved, worktreesWithin } from "./git.ts";

/** Time to look into all the worktrees one request removes. The apps wait 150 s for its answer, and git has to save and delete too. */
const LOOK_MS = 60_000;
/** Repositories looked into at the same time: most of that time goes to waiting for remotes. */
const AT_ONCE = 8;
/** A remote is only asked for what it gives without a window. */
const QUIET = { GCM_INTERACTIVE: "never" };
/** In the trace of git: a remote that would say where its history is cut short, and one that is. Only the first version of the protocol says it before a fetch. */
const TELLS_CUTS = /< [0-9a-f]+ \S+\\0.*\bshallow\b/;
const IS_CUT = / shallow [0-9a-f]{40}/;
/** What git finds the commits of a repository with, in the folders it keeps for it. The rest, such as its hooks, may go. */
const NEEDED = new Set(["HEAD", "commondir", "config", "objects", "packed-refs", "refs", "reftable", "shallow"]);

/** What one request has to look for nested repositories: its time, and what the remotes answered to the look under way. */
export class NestedLook {
  private until = 0;
  private readonly answers = new Map<string, Promise<string | null>>();
  constructor(private ms = LOOK_MS) {}

  /** One look. Only the time spent in here counts: saving the changes takes nothing from it. */
  async during<T>(work: () => Promise<T>): Promise<T> {
    // A remote may have dropped a branch since the look before.
    this.answers.clear();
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

  /** The refs a remote has now with all their history, null when it did not answer to the end or may lack some of it. */
  async refsOf(repo: string, url: string, onDisk: boolean): Promise<string | null> {
    const ask = async () => {
      // From the project: the settings of a repository found in a worktree may name commands to run.
      const { code, stdout, stderr } = await this.git(repo, ["-c", "protocol.version=0", "ls-remote", "--", url], { allowFail: true, env: { ...QUIET, GIT_TRACE_PACKET: "1" } });
      return code === 0 && TELLS_CUTS.test(stderr) && !IS_CUT.test(stderr) ? stdout : null;
    };
    // One on this disk may be in another worktree that the same request removes.
    if (onDisk) return ask();
    const answer = this.answers.get(url) ?? ask();
    this.answers.set(url, answer);
    return answer;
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

/** What the removal of a worktree deletes. */
interface Doomed {
  repo: string;
  worktree: ThreadWorktree;
  /** Folder the repository keeps for it, null when its own is gone. */
  gitDir: string | null;
  /** Its folder, unless it is gone already, and those the repository keeps for it and for the worktrees inside. */
  folders: string[];
}
const goesWith = ({ folders }: Doomed, path: string) => folders.some((folder) => inside(folder, path));

/** A repository to look into, with the options git needs to open it. */
interface Nested {
  dir: string;
  options: string[];
  /** Folder that holds its commits. */
  shared: string;
  /** Path the project gives it when it is a submodule. */
  path: string | null;
}

/** The folder a remote leads to, null when it is not on this disk. */
async function folderOf(dir: string, url: string): Promise<string | null> {
  try {
    const path = url.startsWith("file://") ? fileURLToPath(url) : resolve(dir, url);
    // Git finds library.git under the name library.
    return await realpath(path).catch(() => realpath(`${path}.git`));
  } catch {
    return null;
  }
}

/** The real path behind a path. Throws when the way there goes through what is deleted, be it by a link that leads out again. */
async function lastingPath(doomed: Doomed, path: string): Promise<string> {
  // Throws for links that go round in circles: the walk below would not end.
  await realpath(path);
  let at = "";
  const rest: string[] = [];
  const enter = (target: string) => {
    const { root } = parse(target);
    if (root) at = resolve(at, root);
    rest.unshift(...target.slice(root.length).split(sep === "/" ? "/" : /[\\/]/));
  };
  enter(path);
  while (rest.length) {
    const next = join(at, rest.shift()!);
    const link = await readlink(next).catch(() => null);
    if (link === null) at = await realpath(next);
    else enter(link);
    if (goesWith(doomed, at)) throw new GitError(`${path} goes with the worktree.`);
  }
  return at;
}

/** Throws when git reads a part of a repository from what is deleted. `gitDirs`: the folders git keeps for it. `stores`: those it borrows objects from. */
async function checkLinks(look: NestedLook, doomed: Doomed, gitDirs: string[], stores: string[]): Promise<void> {
  const foldersIn = async (dir: string, only?: Set<string>) => {
    look.timeout();
    const entries = (await readdir(dir, { withFileTypes: true })).filter((e) => !only || only.has(e.name));
    const folders = entries.filter((e) => e.isDirectory()).map((e) => join(dir, e.name));
    for (const link of entries.filter((e) => e.isSymbolicLink())) {
      const target = await lastingPath(doomed, join(dir, link.name));
      if ((await stat(target)).isDirectory()) folders.push(target);
    }
    return folders;
  };
  const lasting = (paths: string[]) => Promise.all(paths.map((path) => lastingPath(doomed, path)));
  const seen = new Set<string>();
  let level = await lasting(stores);
  for (const dir of await lasting(gitDirs)) level.push(...(await foldersIn(dir, NEEDED)));
  while (level.length) {
    const fresh = [...new Set(level)].filter((dir) => !seen.has(dir));
    for (const dir of fresh) seen.add(dir);
    level = (await Promise.all(fresh.map((dir) => foldersIn(dir)))).flat();
  }
}

/** Where a remote is: a folder on this disk, or an address with a host. Null when it was on this disk and is gone. */
async function placeOf(look: NestedLook, dir: string, options: string[], name: string): Promise<{ url: string; onDisk: boolean } | null> {
  const url = (await look.git(dir, [...options, "remote", "get-url", name], { allowFail: true })).stdout.trim();
  const folder = await folderOf(dir, url);
  if (folder) return { url: folder, onDisk: true };
  return /^(?!file:)[^/\\]{2,}:/i.test(url) ? { url, onDisk: false } : null;
}

/** Whether a repository on this disk keeps all it has out of what is deleted. It may be a worktree of one in there, borrow its objects, or have links to it. */
async function staysWhole(look: NestedLook, doomed: Doomed, folder: string): Promise<boolean> {
  const options = existsSync(join(folder, ".git")) ? [] : ["--git-dir=."];
  try {
    // A partial clone gets the files it lacks from its own remote, which may go too when it is on this disk.
    const partial = await look.git(folder, [...options, "config", "--name-only", "--get-regexp", "^remote\\..*\\.promisor$"], { allowFail: true });
    for (const key of partial.stdout.split("\n").filter(Boolean)) {
      if ((await placeOf(look, folder, options, key.slice("remote.".length, -".promisor".length)))?.onDisk !== false) return false;
    }
    const gitDirs = (await look.git(folder, [...options, "rev-parse", "--git-dir", "--git-common-dir"])).stdout.trim().split(/\r?\n/);
    const objects = (await look.git(folder, [...options, "count-objects", "-v"])).stdout.split(/\r?\n/);
    const borrowed = objects.flatMap((line) => /^alternate: (.+)/.exec(line)?.[1] ?? []);
    const absolute = (path: string) => resolve(folder, path);
    await checkLinks(look, doomed, gitDirs.map(absolute), borrowed.map(absolute));
    return true;
  } catch {
    return false;
  }
}

/** The remotes that answer, have their whole history and stay once the worktree is gone, with the commits and tags their refs are on. */
async function remotesOf(look: NestedLook, doomed: Doomed, { dir, options }: Nested): Promise<{ url: string; refs: string[] }[]> {
  const names = (await look.git(dir, [...options, "remote"])).stdout.split("\n").filter(Boolean);
  const remotes = await Promise.all(
    names.map(async (name) => {
      const place = await placeOf(look, dir, options, name);
      if (!place || (place.onDisk && !(await staysWhole(look, doomed, place.url)))) return [];
      const answer = await look.refsOf(doomed.repo, place.url, place.onDisk);
      return answer === null ? [] : [{ url: place.url, refs: answer.split("\n").map((line) => line.split("\t")[0]!) }];
    }),
  );
  return remotes.flat();
}

/** Runs `work` in an empty repository that is deleted afterwards. */
async function inScratch<T>(look: NestedLook, work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "yume-nested-"));
  try {
    await look.git(dir, ["init", "--quiet", "--bare", "--template="]);
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

/** Gets commits of a remote without their files, where it can leave them out. */
async function fetched(look: NestedLook, scratch: string, url: string, ...what: string[]): Promise<boolean> {
  const args = ["--git-dir=.", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "fetch", "--quiet", "--no-tags", "--filter=tree:0", ...what];
  return (await look.git(scratch, args, { allowFail: true, timeoutMs: LOOK_MS, env: QUIET })).code === 0;
}

/** The commit the project itself asks for, when a repository is one of its submodules. */
async function askedCommit(look: NestedLook, { repo, worktree }: Doomed, path: string | null): Promise<string | null> {
  if (!path) return null;
  const asked = await look.git(repo, ["rev-parse", "--verify", "--quiet", `${worktree.baseRef}:${path}`], { allowFail: true });
  return asked.code === 0 ? asked.stdout.trim() : null;
}

/**
 * Whether a repository has commits that nothing outside of what is deleted has. Its own refs prove nothing, those
 * that follow a remote included: that remote may have dropped them since, or go too. The remotes are asked.
 */
async function holdsCommits(look: NestedLook, doomed: Doomed, nested: Nested): Promise<boolean> {
  const { dir, options, shared, path } = nested;
  const tips = await look.git(dir, [...options, "rev-list", "--no-walk", "--all"], { allowFail: true });
  if (tips.code !== 0) return true;
  if (!tips.stdout.trim()) return false;
  const remotes = await remotesOf(look, doomed, nested);
  if (!remotes.length) return true;
  const there = new Set(remotes.flatMap((remote) => remote.refs));
  const refs = await look.git(dir, [...options, "for-each-ref", "--format=%(objectname)"], { allowFail: true });
  const known = [...new Set(refs.stdout.split("\n").filter((ref) => ref && there.has(ref)))];
  const own = await look.git(dir, [...options, "rev-list", "--max-count=1", "--all", "--stdin"], { allowFail: true, input: known.map((ref) => `^${ref}\n`).join("") });
  if (own.code === 0 && !own.stdout.trim()) return false;

  // A remote that moved on is on commits this repository does not have: only their history tells what it still holds.
  return inScratch(look, async (scratch) => {
    await writeFile(join(scratch, "objects", "info", "alternates"), `${join(shared, "objects")}\n`);
    if (existsSync(join(shared, "shallow"))) await copyFile(join(shared, "shallow"), join(scratch, "shallow"));
    for (const [i, { url }] of remotes.entries()) {
      if (!(await fetched(look, scratch, url, "--", url, `+refs/heads/*:refs/${i}/heads/*`, `+refs/tags/*:refs/${i}/tags/*`))) return true;
    }
    const missing = async (except = "") => {
      const found = await look.git(scratch, ["--git-dir=.", "rev-list", "--max-count=1", "--stdin", "--not", "--all"], { allowFail: true, input: tips.stdout + except });
      return found.code !== 0 || found.stdout.trim() !== "";
    };
    if (!(await missing())) return false;
    // The project may ask for a commit that no branch has any more, as long as a remote still gives it.
    const asked = await askedCommit(look, doomed, path);
    if (!asked) return true;
    // Without the objects of this repository: git would not ask for a commit it finds there.
    const given = await Promise.all(remotes.map(({ url }) => inScratch(look, (empty) => fetched(look, empty, url, "--depth=1", "--", url, asked))));
    return !given.includes(true) || missing(`^${asked}\n`);
  });
}

/** Whether git has every file of a folder on the branch of the worktree, as they are now. */
async function isSaved(look: NestedLook, worktree: ThreadWorktree, path: string): Promise<boolean> {
  const ask = (...args: string[]) => look.git(worktree.path, ["--literal-pathspecs", ...args, "--", path]).then((r) => r.stdout);
  return (await ask("ls-files")) !== "" && (await ask("status", "--porcelain", "--ignored")) === "";
}

/**
 * How to name a worktree whose commits are on no branch, null when they are on one. Its repository keeps commits, but
 * only this worktree leads to these: git deletes them some time after it is gone.
 */
async function looseHead(look: NestedLook, dir: string, options: string[], name: string): Promise<string | null> {
  const head = await look.git(dir, [...options, "rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true });
  // A branch without commits yet.
  if (head.code === 1) return null;
  const loose = await look.git(dir, [...options, "rev-list", "--max-count=1", "HEAD", "--not", "--branches", "--tags", "--remotes"], { allowFail: true });
  if (loose.code !== 0) return name;
  const commit = head.stdout.trim().slice(0, 12);
  return loose.stdout.trim() ? `${name} (a worktree with commits on no branch: "git branch <name> ${commit}" keeps them)` : null;
}

/** How to name a repository in the worktree that holds work which would go with it: commits nothing else has, or changes git does not ignore. Null for any other. Adds the folders git keeps for it to `seen`. */
async function holdsWork(look: NestedLook, doomed: Doomed, { path, bare }: { path: string; bare: boolean }, seen: Set<string>): Promise<string | null> {
  const { worktree } = doomed;
  const dir = join(worktree.path, path);
  // Git opens a bare repository only when it is named.
  const options = bare ? ["--git-dir=."] : [];
  const at = await look.git(dir, [...options, "rev-parse", "--absolute-git-dir", "--git-common-dir"], { allowFail: true });
  // A .git that leads nowhere has nothing left to lose. One that git will not open may.
  if (at.code !== 0) return /not a git repository/i.test(at.stderr) ? null : path;
  const [gitDir, shared] = await Promise.all(at.stdout.trim().split(/\r?\n/).map((found) => realpath(resolve(dir, found))));
  // Not a repository after all: git went up to the worktree.
  if (gitDir === doomed.gitDir) return null;
  seen.add(gitDir!).add(shared!);
  const goes = goesWith(doomed, shared!);
  // One that keeps its commits elsewhere, such as another worktree of the project, only loses those it alone leads to.
  const loose = !goes && gitDir !== shared ? await looseHead(look, dir, options, path) : null;
  if (loose) return loose;
  const commits = goes && (await holdsCommits(look, doomed, { dir, options, shared: shared!, path }));
  // To git, the files of a bare one are like any others: the branch has those a project keeps for its tests.
  if (bare) return commits && !(await isSaved(look, worktree, path)) ? path : null;
  if (commits) return path;
  const ignored = await look.git(worktree.path, ["check-ignore", "--quiet", "--", path], { allowFail: true });
  return ignored.code !== 0 && (await unsaved(dir, look.timeout())).length ? path : null;
}

/** How to name a submodule that git still keeps for the worktree without its folder, when it has commits of its own. `name`: the one git gave it. */
async function keptHoldsCommits(look: NestedLook, doomed: Doomed, dir: string, name: string): Promise<string | null> {
  const named = await look.git(doomed.repo, ["config", "--blob", `${doomed.worktree.baseRef}:.gitmodules`, `submodule.${name}.path`], { allowFail: true });
  // Its settings may still name the folder that is gone: git would not start.
  const nested = { dir, options: ["--git-dir=.", "--work-tree=."], shared: dir, path: named.stdout.trim() || null };
  return (await holdsCommits(look, doomed, nested)) ? `${name} (a submodule without its folder, kept in ${dir})` : null;
}

/** The names of those that hold work, as `holds` gives them. One there was no time to look into counts. */
async function withWork<T extends { path: string }>(look: NestedLook, repos: T[], holds: (repo: T) => Promise<string | null>): Promise<string[]> {
  const held: (string | null)[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < repos.length; i = next++) {
      held[i] = await holds(repos[i]!).catch((err: unknown) => {
        if (!look.over) throw err;
        return repos[i]!.path;
      });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return held.filter((name) => name !== null);
}

/** The repositories in a worktree, and what git keeps for it without a folder, that hold work of their own. `there`: whether it still has its folder. */
async function nestedWork(look: NestedLook, repo: string, worktree: ThreadWorktree): Promise<{ there: boolean; names: string[] }> {
  const there = await hasWorktree(worktree, look.timeout());
  const known = await worktreesWithin(repo, worktree.path, () => look.timeout());
  const own = there ? await realpath(await gitDirOf(worktree.path, look.timeout())) : null;
  const gitDirs = [...new Set([...(own ? [own] : []), ...known.map(({ gitDir }) => gitDir)])];
  const doomed = { repo, worktree, gitDir: own, folders: [...(there ? [await realpath(worktree.path)] : []), ...gitDirs] };
  const seen = new Set<string>();
  const names = there ? await withWork(look, await repositories(look, worktree.path), (found) => holdsWork(look, doomed, found, seen)) : [];
  const gone = known.filter(({ gitDir }) => gitDir !== own && !seen.has(gitDir)).map(({ path, gitDir }) => ({ path: path.split(sep).join("/") || basename(worktree.path), gitDir }));
  names.push(...(await withWork(look, gone, ({ path, gitDir }) => looseHead(look, repo, [`--git-dir=${gitDir}`], path))));
  for (const modules of gitDirs.map((gitDir) => join(gitDir, "modules")).filter((path) => existsSync(path))) {
    const kept = (await repositories(look, modules)).map(({ path }) => ({ path, dir: join(modules, path) })).filter(({ dir }) => !seen.has(dir));
    names.push(...(await withWork(look, kept, ({ path, dir }) => keptHoldsCommits(look, doomed, dir, path))));
  }
  return { there, names };
}

/**
 * Refuses to delete a worktree that holds other repositories with work of their own, or that there was no time to look
 * into: its branch would only keep a link to them. Git may still keep such work once the folder was deleted by hand.
 */
export async function refuseNestedWork(repo: string, worktree: ThreadWorktree, look = new NestedLook()): Promise<void> {
  await look.during(async () => {
    const found = await nestedWork(look, repo, worktree).catch((err: unknown) => {
      if (!look.over) throw err;
      return null;
    });
    if (!found || look.over) {
      throw new GitError(
        `Yume had no time left to look into the other git repositories in the worktree of this thread (${worktree.path})${found?.names.length ? `: ${found.names.join(", ")}` : ""}. A remote may be slow to answer. Nothing was removed. Try again later, or archive the thread without removing its worktree.`,
      );
    }
    const { there, names } = found;
    if (!names.length) return;
    const remotes = "A remote that does not answer, has only a part of its history (a shallow clone) or needs files of the worktree counts as having nothing, and a branch it no longer has counts as work until you run git fetch --prune.";
    if (!there) {
      throw new GitError(
        `The worktree folder of this thread (${worktree.path}) is gone, but git still keeps work for it that Yume finds nowhere else: ${names.join(", ")}. Going on would delete that work, so nothing was changed. Push it from where it is kept, or put it on a branch, then try again. ${remotes} Archiving the thread without removing its worktree deletes nothing.`,
      );
    }
    throw new GitError(
      `The worktree of this thread (${worktree.path}) holds another git repository with work that Yume finds nowhere else: ${names.join(", ")}. The branch of the thread cannot keep it, so nothing was removed. Push that work or move the repository out of the worktree, then try again. ${remotes} You can also archive the thread without removing its worktree.`,
    );
  });
}
