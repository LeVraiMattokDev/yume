import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { copyFile, lstat, open, readdir, readFile, realpath, rename, rm, rmdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { EditorId, GitDiff, GitFileChange, GitFileStatus, GitLogEntry, GitOverview, GitStatus, Thread, ThreadWorktree } from "@yume/protocol";
import { fileId } from "./file-id.ts";
import { imageType, MAX_IMAGE_BYTES, previewImageType, readPreview } from "./files.ts";
import { workingRevision } from "./git-revision.ts";
import { childEnv, killTree, resolveCommand, spawnCommand } from "./providers/process.ts";

export class GitError extends Error {}

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
  stdoutTruncated?: boolean;
}

/** Settings of a received folder may name commands to run: none of these is needed to read it. */
const SAFE = ["-c", "core.fsmonitor=false", "-c", "safe.bareRepository=explicit"];
/** Settings of the user that would change what git answers. `worktree remove` looks for new files as `status` does. */
const PLAIN = ["-c", "core.quotepath=off", "-c", "color.ui=false", "-c", "status.showUntrackedFiles=all", "-c", "diff.autoRefreshIndex=false"];
const DIFF = ["diff", "--no-ext-diff", "--no-textconv"];
/** Reading history and previewing committed images must not fetch objects from a partial clone. */
const LOCAL_OBJECTS = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" };

/** Exit code of a git that was stopped, as the `timeout` command gives it. */
const STOPPED = 124;
/** Time for a stopped git to be gone. One that waits for a network folder may stay. */
export const GONE_MS = 5000;
/** Commands that lock the index of a repository while they work. */
const LOCKING = new Set(["add", "checkout", "commit", "merge", "reset", "rm"]);

/** Runs git without a shell or pager, raw output (paths may contain anything). */
export function git(cwd: string, args: string[], opts: { allowFail?: boolean; timeoutMs?: number; env?: Record<string, string>; input?: string; maxStdoutBytes?: number; encoding?: "base64" } = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    // By its full path: on Windows, a bare name would first be looked for in `cwd`.
    const file = resolveCommand("git");
    if (!file) return reject(new GitError("git not found"));
    const child = spawnCommand(file, [...SAFE, ...PLAIN, ...args], {
      cwd,
      detached: process.platform !== "win32",
      env: childEnv({ GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C", ...askpass(file), ...opts.env }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    // git may end before it reads everything: its exit code tells.
    child.stdin?.on("error", () => {});
    child.stdin?.end(opts.input ?? "");
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let remaining = opts.maxStdoutBytes ?? Infinity;
    let stdoutTruncated = false;
    const end = (code: number, why?: string) => {
      clearTimeout(timer);
      const r = { code, stdout: Buffer.concat(out).toString(opts.encoding), stderr: why ?? readable(Buffer.concat(err).toString("utf8")), stdoutTruncated };
      if (r.code !== 0 && !opts.allowFail) reject(new GitError(r.stderr.trim() || `git ${args[0]}: code ${r.code}`));
      else resolve(r);
    };
    const limit = opts.timeoutMs ?? 20_000;
    const timer = setTimeout(() => {
      const command = args.find((a) => !a.startsWith("-"))!;
      child.removeAllListeners("close");
      const answer = () => end(STOPPED, `git ${command} did not answer in ${Math.round(limit / 1000)} s, it was stopped.`);
      stop(child, command, cwd, opts.env?.GIT_INDEX_FILE).then(answer, answer);
    }, limit);
    child.stdout?.on("data", (d: Buffer) => {
      if (d.length > remaining) stdoutTruncated = true;
      if (remaining > 0) out.push(d.subarray(0, remaining));
      remaining -= Math.min(remaining, d.length);
    });
    child.stderr?.on("data", (d: Buffer) => err.push(d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new GitError(`git did not start: ${e.message}`));
    });
    child.on("close", (code) => end(code ?? 1));
  });
}

/** Stops a git that takes too long, with the lock it would leave: every git after it would fail, those of the user too. */
async function stop(child: ChildProcess, command: string, cwd: string, index?: string) {
  const gone = child.exitCode === null && new Promise((done) => child.once("exit", done));
  // Its children too (ssh, a signing tool waiting for a passphrase): they would hold its output open.
  killTree(child.pid, "SIGKILL");
  if (!gone) return;
  await Promise.race([gone, wait(GONE_MS)]);
  if (!LOCKING.has(command)) return;
  if (index) return rm(resolve(cwd, index + ".lock"), { force: true });
  const { stdout } = await git(cwd, ["rev-parse", "--git-path", "index.lock"]);
  await rm(resolve(cwd, stdout.trim()), { force: true });
}

/**
 * On Windows ssh asks for the passphrase of a key in a console nobody sees, and waits forever. It uses the
 * window the user set for that instead, or fails at once: git, called with the question, is no such window.
 */
const askpass = (file: string) => (process.platform === "win32" ? { SSH_ASKPASS_REQUIRE: "force", SSH_ASKPASS: process.env.SSH_ASKPASS ?? file } : {});

/** What git says of a failure. On Windows it warns about the line endings of every file it reads: enough to bury the reason. */
function readable(stderr: string): string {
  const lock = /Unable to create '(.+\.lock)': File exists/.exec(stderr)?.[1];
  if (lock) return `Another git command is at work in this repository, or one was cut short. If none is running, delete ${lock}, then try again.`;
  return stderr.replace(/^warning: .*(LF|CRLF) will be replaced by (LF|CRLF).*\r?\n/gm, "");
}

/** Where a folder sits in its repository ("" at the root, "packages/app/" below), null outside of any. Throws when git does not answer in the time given. */
async function repoPrefix(cwd: string, timeoutMs?: number): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  const r = await git(cwd, ["rev-parse", "--is-inside-work-tree", "--show-prefix"], { allowFail: true, timeoutMs });
  if (timeoutMs !== undefined && r.code === STOPPED) throw new GitError(r.stderr);
  const [inside, prefix] = r.stdout.split(/\r?\n/);
  return r.code === 0 && inside === "true" ? (prefix ?? "") : null;
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  return (await repoPrefix(cwd)) !== null;
}

/** Why git will not open a repository (it belongs to another user, for one), null when there is none. */
async function refusal(cwd: string): Promise<string | null> {
  if (!existsSync(cwd)) return null;
  const r = await git(cwd, ["rev-parse", "--git-dir"], { allowFail: true });
  return r.code === 0 || /not a git repository/i.test(r.stderr) ? null : r.stderr.trim();
}

/**
 * Names Windows keeps for devices, with or without an extension. Git lists such a file and can neither read nor
 * delete it. Agents leave some behind: in Git Bash, `> nul` makes a real file.
 */
const isDeviceName = (path: string) => process.platform === "win32" && /(^|\/)(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^/]*)?(\/|$)/i.test(path);

/** Whether a thread's worktree is still there. Its folder alone proves nothing: Windows may keep files that were in use. */
export const hasWorktree = async ({ path }: ThreadWorktree, timeoutMs?: number): Promise<boolean> => (await repoPrefix(path, timeoutMs)) === "";

/** Folder git keeps for a worktree inside the repository. */
export const gitDirOf = async (path: string, timeoutMs?: number) => (await git(path, ["rev-parse", "--absolute-git-dir"], { timeoutMs })).stdout.trim();

/** Real path of a folder that may be gone. */
async function realPathOf(path: string): Promise<string> {
  const parent = dirname(path);
  return realpath(path).catch(async () => (parent === path ? path : join(await realPathOf(parent), basename(path))));
}

/** A worktree a repository knows, whether its folder is still there or not. */
export interface KnownWorktree {
  /** Its real path, relative to the folder it was looked for in: "" for that folder itself. */
  path: string;
  /** Folder git keeps for it inside the repository. */
  gitDir: string;
}

/** The worktrees of a repository at `path` or below. None when there is no repository any more. `timeout`: how long the next step may take, it throws to give up. */
export async function worktreesWithin(repo: string, path: string, timeout?: () => number): Promise<KnownWorktree[]> {
  const shared = await git(repo, ["rev-parse", "--git-common-dir"], { allowFail: true, timeoutMs: timeout?.() });
  if (shared.code !== 0) {
    if (/not a git repository/i.test(shared.stderr)) return [];
    throw new GitError(shared.stderr.trim());
  }
  const all = join(await realpath(resolve(repo, shared.stdout.trim())), "worktrees");
  const top = await realPathOf(path);
  const found: KnownWorktree[] = [];
  for (const name of existsSync(all) ? await readdir(all) : []) {
    timeout?.();
    const gitDir = join(all, name);
    const dotGit = await readFile(join(gitDir, "gitdir"), "utf8").catch(() => "");
    if (!dotGit) continue;
    const folder = await realPathOf(dirname(resolve(gitDir, dotGit.trim())));
    if (inside(top, folder)) found.push({ path: relative(top, folder), gitDir });
  }
  return found;
}

/**
 * Makes git forget the worktrees at `path` or below whose folder is gone. `git worktree prune` would forget those of
 * other threads too, with the commits of their submodules.
 */
async function pruneWithin(repo: string, path: string) {
  for (const { path: below, gitDir } of await worktreesWithin(repo, path)) {
    if (existsSync(join(path, below, ".git")) || existsSync(join(gitDir, "locked"))) continue;
    await rm(gitDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** File of Yume in the folder git keeps for a worktree, which goes with it. */
const MARK = "yume";
const newMark = () => randomBytes(12).toString("hex");

/** What tells a folder from one made later under its name. Undefined for anything else, or on a disk that does not say when a folder was made. */
export async function folderId(path: string): Promise<string | undefined> {
  const stat = await lstat(path, { bigint: true }).catch(() => null);
  return stat?.isDirectory() && stat.birthtimeNs ? fileId(stat) : undefined;
}

/** Marks a worktree as the thread's, and notes its folder. Where the mark cannot be written, it goes by its branch. */
export async function markWorktree(worktree: ThreadWorktree): Promise<ThreadWorktree> {
  const mark = worktree.mark ?? newMark();
  const folder = await folderId(worktree.path);
  try {
    await writeFile(join(await gitDirOf(worktree.path), MARK), mark);
    return { ...worktree, mark, folder };
  } catch (err) {
    console.warn(`[git] could not mark ${worktree.path}`, err);
    return { ...worktree, mark: undefined, folder };
  }
}

/** Whether the branch made for a thread is, or was, the one of a worktree. For those without a mark. */
async function hasBeenOn(path: string, gitDir: string, branch: string): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  const names = [git(path, ["symbolic-ref", "--quiet", "HEAD"], { allowFail: true }).then((r) => r.stdout)];
  // Git leaves the branch during a rebase, and notes it there.
  for (const work of ["rebase-merge", "rebase-apply"]) names.push(readFile(join(gitDir, work, "head-name"), "utf8").catch(() => ""));
  if ((await Promise.all(names)).some((name) => name.trim() === ref)) return true;
  const moves = await git(path, ["log", "--walk-reflogs", "--format=%gs", "HEAD", "--"], { allowFail: true });
  return moves.stdout.split("\n").some((move) => move.startsWith(`checkout: moving from ${branch} to `) || move.startsWith(`Branch: renamed ${ref} to `));
}

/**
 * Real path of the worktree made for a thread, whatever branch it is on now. Null when something else took its
 * place: a link, a repository of its own, or another worktree of `repo`.
 * Git keeps a folder for each worktree inside the repository, and each of the two names the other.
 */
export async function ownWorktree(repo: string, { path, branch, mark }: ThreadWorktree): Promise<string | null> {
  const stat = await lstat(path).catch(() => null);
  if (!stat?.isDirectory()) return null;
  const [shared, found] = await Promise.all([
    git(repo, ["rev-parse", "--git-common-dir"]),
    git(path, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { allowFail: true }),
  ]);
  if (found.code !== 0) return null;
  const [top, gitDir] = await Promise.all(found.stdout.trim().split(/\r?\n/).map((dir) => realpath(dir)));
  const folder = await realpath(path);
  if (top !== folder || dirname(gitDir!) !== join(await realpath(resolve(repo, shared.stdout.trim())), "worktrees")) return null;
  // Relative to the folder it is in with `worktree.useRelativePaths`.
  const named = await readFile(join(gitDir!, "gitdir"), "utf8").then((file) => realpath(dirname(resolve(gitDir!, file.trim()))), () => null);
  if (named !== folder) return null;
  const own = mark ? (await readFile(join(gitDir!, MARK), "utf8").catch(() => null)) === mark : await hasBeenOn(path, gitDir!, branch);
  return own ? folder : null;
}

/**
 * Whether a folder of a thread, that of its worktree unless `path` names another, now holds something else, which is
 * not Yume's to delete. What git does not vouch for is the thread's only if it is the same folder on the disk: one
 * that a removal could not empty, or a worktree whose project is gone. Nothing there is nothing to protect.
 */
export async function isTakenOver(repo: string, worktree: ThreadWorktree, path = worktree.path): Promise<boolean> {
  if (!existsSync(path)) return false;
  if (path === worktree.path && (await ownWorktree(repo, worktree).catch(() => null))) return false;
  const id = await folderId(path);
  if (!id) return true;
  const dotGit = join(path, ".git");
  if (!existsSync(dotGit)) return !worktree.left?.includes(id);
  // Git gives a worktree a file that leads to its repository, never a folder.
  const gitDir = await readFile(dotGit, "utf8").then((file) => /^gitdir: (.+)/.exec(file)?.[1], () => undefined);
  const orphan = gitDir !== undefined && !existsSync(resolve(path, gitDir));
  return !orphan || !(id === worktree.folder || worktree.left?.includes(id));
}

function slugify(s: string) {
  const slug =
    s
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "thread";
  return isDeviceName(slug) ? `${slug}-` : slug;
}

/** Where a worktree starts. */
export interface StartPoint {
  /** Branch checked out in the project folder, or the short commit on a detached HEAD. */
  ref: string;
  commit: string;
}

/** The commit checked out in the project folder. Fails when a worktree cannot be made from it. */
export async function startPoint(repo: string): Promise<StartPoint> {
  if (!(await isGitRepo(repo))) throw new GitError((await refusal(repo)) ?? "This project is not a git repository: cannot create a worktree.");
  const head = await git(repo, ["rev-parse", "--verify", "HEAD"], { allowFail: true });
  if (head.code !== 0) throw new GitError("The repository has no commits yet: create one before isolating a thread.");
  const commit = head.stdout.trim();
  return { ref: (await currentBranch(repo)) ?? commit.slice(0, 12), commit };
}

/**
 * Creates an isolated worktree for a thread: `git worktree add -b yume/<slug>-<id> <dir> <commit>`.
 * The folder lives under the daemon's data folder, outside the repo: <data>/worktrees/<project>/<branch>.
 */
export async function createWorktree(opts: {
  repo: string;
  root: string;
  projectName: string;
  threadId: string;
  title: string;
  /** Omitted: the project folder's current commit. */
  from?: StartPoint;
}): Promise<ThreadWorktree> {
  const from = opts.from ?? (await startPoint(opts.repo));
  let name = `${slugify(opts.title)}-${opts.threadId.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
  const taken = await git(opts.repo, ["show-ref", "--verify", "--quiet", `refs/heads/yume/${name}`], { allowFail: true });
  if (taken.code === 0) name += `-${Date.now().toString(36)}`;
  const branch = `yume/${name}`;
  // Readable folder: <data>/worktrees/<project>/<branch>.
  const path = join(opts.root, slugify(opts.projectName), name);
  mkdirSync(dirname(path), { recursive: true });
  const worktree = { path, branch, baseRef: from.ref, mark: newMark() };
  const add = () => addWorktree(opts.repo, worktree, ["-b", branch, path, from.commit]);
  return add().catch(async (err: Error) => {
    await dropUnfinished(opts.repo, worktree);
    // Git makes the branch first, and leaves it there when it cannot write the files.
    await git(opts.repo, ["branch", "-D", branch], { allowFail: true });
    if (!/Filename too long/.test(err.message)) throw err;
    // Kept in the repository: any other git run in the worktree would take these files for deleted.
    await git(opts.repo, ["config", "core.longpaths", "true"]);
    return add();
  });
}

/** Why a worktree is locked while Yume makes it. Another one made at the same place, locked or not, does not say so. */
export const lockReason = ({ mark, branch }: ThreadWorktree) => `Yume is making this worktree (${mark ?? branch})`;

/** Makes the worktree of a thread. Its lock tells whose it is before its mark can, and goes last. */
async function addWorktree(repo: string, worktree: ThreadWorktree, args: string[]): Promise<ThreadWorktree> {
  const add = (options: string[]) => git(repo, ["worktree", "add", ...options, ...args], { timeoutMs: 120_000 });
  await add(["--lock", "--reason", lockReason(worktree)]).catch((err: Error) => {
    // Before git 2.33, a lock had no reason to give.
    if (!/unknown option/.test(err.message)) throw err;
    return add([]);
  });
  return finishWorktree(repo, worktree);
}

async function finishWorktree(repo: string, worktree: ThreadWorktree): Promise<ThreadWorktree> {
  const marked = await markWorktree(worktree);
  await git(repo, ["worktree", "unlock", worktree.path], { allowFail: true });
  return marked;
}

/** The worktree Yume was making when git or the daemon was stopped, null when there is none. `whole`: git had written every file, since the index comes last. */
async function unfinished(worktree: ThreadWorktree): Promise<{ whole: boolean } | null> {
  const { path } = worktree;
  if (!existsSync(path)) return null;
  const { code, stdout } = await git(path, ["rev-parse", "--git-path", "locked", "--git-path", "index"], { allowFail: true });
  if (code !== 0) return null;
  const [locked, index] = stdout.split("\n").map((file) => resolve(path, file));
  const reason = await readFile(locked!, "utf8").catch(() => "");
  return reason.trim() === lockReason(worktree) ? { whole: existsSync(index!) } : null;
}

async function dropUnfinished(repo: string, worktree: ThreadWorktree) {
  if (!(await unfinished(worktree))) return;
  // Twice, for the lock.
  await git(repo, ["worktree", "remove", "--force", "--force", worktree.path], { allowFail: true, timeoutMs: 120_000 });
}

/** Commits what is pending in a worktree to its branch, so that removing it loses nothing but what git ignores. */
export async function saveWorktree(worktree: ThreadWorktree, message: string) {
  if (!(await hasWorktree(worktree))) return;
  const { branch, files } = await gitStatus(worktree.path);
  if (branch !== worktree.branch && (!branch || files.length)) {
    throw new GitError(`Its worktree is not on ${worktree.branch}: switch it back first, so that nothing is lost.`);
  }
  if (files.length) await gitCommit(worktree.path, message, undefined, { everything: true });
}

/** A program that just closed may hold its files for a few seconds (Windows). */
const MOVE_TRIES = 15;
const MOVE_EVERY_MS = 200;

/** Moves the folder `id` out of its place. False when another one had come there since the check: it is put back. */
async function setAside(path: string, aside: string, id: string): Promise<boolean> {
  await rename(path, aside);
  if ((await folderId(aside)) === id) return true;
  await rename(aside, path).catch((err: unknown) => console.warn(`[git] could not put ${path} back, it is now ${aside}`, err));
  return false;
}

/**
 * Deletes what git left of a worktree, whose folder was `id`. It leaves its place first, in one move: a folder that
 * somebody makes there is never the one being deleted. Answers where the rest is while a file in use keeps it, null
 * when nothing of it is left.
 */
async function eraseRest(path: string, id: string): Promise<string | null> {
  const aside = `${path}-old-${randomBytes(6).toString("hex")}`;
  for (let left = MOVE_TRIES; (await folderId(path)) === id; left--) {
    if (!left) return path;
    const moved = await setAside(path, aside, id).catch(() => null);
    if (moved === null) {
      await wait(MOVE_EVERY_MS);
      continue;
    }
    if (!moved) return null;
    await rm(aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    return existsSync(aside) ? aside : null;
  }
  return null;
}

/** Exit code of a git that refused to start: nothing was changed. */
const REFUSED = 128;

/** What a removal would lose, submodules included. */
export async function unsaved(path: string, timeoutMs?: number): Promise<string[]> {
  const { stdout } = await git(path, ["status", "--porcelain=v2", "-z", "--ignore-submodules=none"], { timeoutMs });
  return parseStatusV2(stdout).files.map((f) => f.path);
}

/**
 * Removes a thread's worktree, and tells where that leaves its branch, which is kept. Fails when the worktree is still
 * there afterwards (locked by hand, for one), and changes nothing when something else took its place, or when it holds
 * changes that are not committed. `force`: these go too. `check` throws when it holds something else that would be lost:
 * it is asked right before git deletes.
 */
export async function removeWorktree(repo: string, worktree: ThreadWorktree, { force = false, check = async () => {} }: { force?: boolean; check?: () => Promise<void> } = {}): Promise<ThreadWorktree> {
  // Read before the check: what comes there from now on has another one.
  const id = await folderId(worktree.path);
  if (await isTakenOver(repo, worktree)) throw new GitError(`Something else took the place of this worktree (${worktree.path}): it was left as it is.`);
  const saved = (await hasWorktree(worktree)) && (await isBranch(repo, worktree.branch));
  const gitDir = saved ? await gitDirOf(worktree.path) : null;
  const head = await ownHead(repo, worktree);
  const remove = (...options: string[]) => git(repo, ["worktree", "remove", ...options, worktree.path], { allowFail: true, timeoutMs: 120_000 });
  await check();
  // Without --force, git looks for changes itself right before it deletes.
  let { code, stderr } = await remove(...(force ? ["--force"] : []));
  if (!force && code === REFUSED && (await hasWorktree(worktree))) {
    await check();
    const files = await unsaved(worktree.path);
    if (files.length) {
      const names = files.slice(0, 3).join(", ") + (files.length > 3 ? ", ..." : "");
      throw new GitError(`The worktree of this thread (${worktree.path}) changed after its work was saved: ${names}. Nothing was removed. Try again to save these changes too.`);
    }
    // Git also refuses for a submodule, or for a file it cannot read under a name Windows keeps for devices.
    ({ code, stderr } = await remove("--force"));
  }
  const stays = () => new GitError(`Git could not remove the worktree of this thread (${worktree.path}): ${stderr.trim() || "it is still there"}`);
  if (code === REFUSED && (await hasWorktree(worktree))) throw stays();
  // One of these two is gone once git deletes, which it does after all its checks. Until then, a git that was stopped
  // or crashed proves nothing.
  if (gitDir && (code === REFUSED || (existsSync(gitDir) && existsSync(join(worktree.path, ".git"))))) {
    // Some files may be gone already: the next try would save that as a change. Those still there are left as they are.
    if (code !== REFUSED) await git(worktree.path, ["checkout-index", "--all", "--quiet"], { allowFail: true, timeoutMs: 120_000 });
    throw stays();
  }
  // Git gives up on a file still in use, and leaves the rest of the folder behind. Without its branch in this
  // repository (cloned again since), the folder is the only copy of the work: it stays. So does a folder made
  // there meanwhile, and one on a disk that does not tell it from another.
  const rest = saved && id ? await eraseRest(worktree.path, id) : null;
  await pruneWithin(repo, worktree.path).catch((err: unknown) => console.warn(`[git] still known, though removed: ${worktree.path}`, err));
  if (await hasWorktree(worktree)) throw stays();
  const removed = { ...worktree, ...(head && { head }) };
  if (!rest) return removed;
  removed.left = [...new Set([...(worktree.left ?? []), id!])];
  if (rest !== worktree.path) removed.aside = [...(worktree.aside ?? []), rest];
  return removed;
}

/**
 * Checks a removed worktree out again, on its branch and in its folder. Answers the same `worktree` when there was
 * nothing to do: something is checked out there, the thread's or not, or its branch is gone. Refused when its folder
 * holds something else that is not the thread's. `check` throws when git still keeps work for a folder deleted by hand:
 * making the worktree again deletes that.
 */
export async function restoreWorktree(repo: string, worktree: ThreadWorktree, check = async () => {}): Promise<ThreadWorktree> {
  const started = await unfinished(worktree);
  if (started?.whole) return finishWorktree(repo, worktree);
  if (started) await dropUnfinished(repo, worktree);
  if ((await hasWorktree(worktree)) || !(await isGitRepo(repo)) || !(await isBranch(repo, worktree.branch))) return worktree;
  await check();
  // An empty folder holds nobody's work. A link is not one: Windows would remove it.
  if ((await lstat(worktree.path).catch(() => null))?.isDirectory()) await rmdir(worktree.path).catch(() => {});
  const takenOver = () => new GitError(`Something else is now where the worktree of this thread was (${worktree.path}). Move it away, then try again: nothing was changed.`);
  const id = await folderId(worktree.path);
  if (await isTakenOver(repo, worktree)) throw takenOver();
  // Its folder may have been deleted by hand: git still knows it, and would refuse.
  await pruneWithin(repo, worktree.path);
  // What a file in use kept there is set aside: git wants the folder for itself.
  const aside = existsSync(worktree.path) ? `${worktree.path}-old-${Date.now().toString(36)}` : null;
  if (aside && !(id && (await setAside(worktree.path, aside, id)))) throw takenOver();
  // Git may take minutes to write the files: another folder may have taken the place of that one since.
  const isAside = async () => aside !== null && (await folderId(aside)) === id;
  const restored = await addWorktree(repo, worktree, [worktree.path, worktree.branch]).catch(async (err: unknown) => {
    await dropUnfinished(repo, worktree);
    if (await isAside()) await rename(aside!, worktree.path).catch(() => {});
    throw err;
  });
  // A .git left in there leads to the worktree that just came back.
  if (await isAside()) await rm(join(aside!, ".git"), { force: true }).catch(() => {});
  return aside ? { ...restored, aside: [...(restored.aside ?? []), aside] } : restored;
}

/** Drops a worktree Yume just made for a thread that was never saved: its folder and its branch (no work in it yet). */
export async function discardWorktree(repo: string, worktree: ThreadWorktree) {
  await removeWorktree(repo, worktree, { force: true }).catch((err: unknown) => console.warn(`[git] left behind: ${worktree.path}`, err));
  await git(repo, ["branch", "-D", worktree.branch], { allowFail: true });
}

/** Commit of the branch of a worktree while it is checked out there: nobody else can have made it again. */
async function ownHead(repo: string, { path, branch }: ThreadWorktree): Promise<string | null> {
  const head = await branchHead(repo, branch);
  if (!head || !existsSync(path)) return null;
  const current = await git(path, ["symbolic-ref", "--quiet", "HEAD"], { allowFail: true });
  return current.stdout.trim() === `refs/heads/${branch}` && (await branchHead(path, branch)) === head ? head : null;
}

/**
 * The commit up to which the branch of a worktree can go, null when it may hold other work than the thread's.
 * It is the thread's while checked out in its worktree, or where it was left; otherwise, another branch must hold its commits.
 */
export async function branchToDrop(repo: string, worktree: ThreadWorktree): Promise<string | null> {
  const head = await branchHead(repo, worktree.branch);
  if (!head || head === worktree.head || head === (await ownHead(repo, worktree))) return head;
  const holders = await git(repo, ["for-each-ref", "--format=%(refname)", "--contains", head, "refs/heads", "refs/remotes"], { allowFail: true });
  return holders.stdout.split("\n").some((name) => name && name !== `refs/heads/${worktree.branch}`) ? head : null;
}

/**
 * Makes git forget a worktree whose folder is gone, with its branch, merged or not, if it is still on `head`.
 * Another branch checked out there stays, and so does its own if the project is on it.
 */
export async function forgetWorktree(repo: string, worktree: ThreadWorktree, head: string | null) {
  if (existsSync(worktree.path)) return;
  if (await isGitRepo(repo)) {
    // Twice: a worktree locked by hand goes too.
    await git(repo, ["worktree", "remove", "--force", "--force", worktree.path], { allowFail: true });
    const ref = `refs/heads/${worktree.branch}`;
    const { stdout } = await git(repo, ["worktree", "list", "--porcelain"]);
    // Git itself compares the commit as it deletes, which `branch -D` does not.
    if (head && !stdout.split("\n").includes(`branch ${ref}`) && (await git(repo, ["update-ref", "-d", ref, head], { allowFail: true })).code === 0) {
      await git(repo, ["config", "--remove-section", `branch.${worktree.branch}`], { allowFail: true });
    }
  }
  // The folder of the project, once it holds nothing else.
  await rmdir(dirname(worktree.path)).catch(() => {});
}

const STATUS_CODES: Record<string, GitFileStatus> = {
  M: "modified",
  T: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  C: "added",
  U: "conflicted",
};

/** After git rm --cached the same path occurs twice. Commit its staged removal first.
 * The local copy becomes a new selectable file once that removal is committed. */
function selectable(files: GitFileChange[]) {
  const removed = new Set(files.filter((f) => f.status === "deleted").map((f) => f.path));
  return files.filter((f) => f.status !== "untracked" || !removed.has(f.path));
}

/** Count the change that would be committed. When the disk is back at HEAD, the index
 * can hold the only edited copy, including a new file since removed on disk. */
async function workingChanges(cwd: string) {
  const [status, net, staged] = await Promise.all([
    git(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]),
    git(cwd, [...DIFF, "-M", "--numstat", "-z", "HEAD", "--"], { allowFail: true }),
    git(cwd, [...DIFF, "-M", "--cached", "--numstat", "-z"]),
  ]);
  const result = parseStatusV2(status.stdout);
  const initial = status.stdout.includes("# branch.oid (initial)\0");
  if (!initial && net.code !== 0) throw new GitError(net.stderr.trim() || "Could not read the changes against HEAD.");
  const counts = (out: string) => new Map(parseNumstatZ(out).map(([path, additions, deletions]) => [path, { additions, deletions }]));
  const working = counts(net.stdout);
  const cached = counts(staged.stdout);
  const indexOnly = new Set<string>();
  for (const f of result.files) {
    if (f.status === "untracked" || f.status === "conflicted") continue;
    let change = working.get(f.path);
    const saved = cached.get(f.path);
    // With index refresh off, numstat can still list a binary whose bytes match HEAD.
    if (!initial && saved && !f.staged && change?.additions === 0 && change.deletions === 0) {
      const disk = await git(cwd, [...DIFF, "-p", "HEAD", "--", exactFile(f.path)], { maxStdoutBytes: 1 });
      if (!disk.stdout) change = undefined;
    }
    if (!change && saved && (!initial || f.status === "deleted")) {
      indexOnly.add(f.path);
      f.staged = true;
      if (f.status === "deleted") f.status = f.oldPath ? "renamed" : "added";
    }
    Object.assign(f, change ?? saved);
  }
  return { status, result, initial, indexOnly };
}

/** Full status: branch, ahead/behind, changed files of the folder with +/- (paths from the repository root). */
export async function gitStatus(cwd: string, { review = false } = {}): Promise<GitStatus> {
  const prefix = await repoPrefix(cwd);
  if (prefix === null) return { isRepo: false, missing: !existsSync(cwd), refusal: await refusal(cwd), branch: null, upstream: null, ahead: 0, behind: 0, files: [], at: Date.now() };
  const { status, result, initial } = await workingChanges(cwd);
  result.files = selectable(result.files.filter((f) => f.path.startsWith(prefix)));
  for (const f of result.files) {
    if (f.status === "untracked" || (initial && f.status === "added" && !f.staged)) {
      f.additions = countLines(join(cwd, f.path.slice(prefix.length)));
      f.deletions = 0;
    }
  }
  if (review) result.revision = await workingRevision(cwd, prefix, status.stdout, result.files);
  return { ...result, prefix, at: Date.now() };
}

export function parseStatusV2(out: string): Omit<GitStatus, "at"> {
  const status: Omit<GitStatus, "at"> = { isRepo: true, branch: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const fields = out.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i]!;
    if (!line) continue;
    if (line.startsWith("# branch.head ")) {
      const head = line.slice(14);
      status.branch = head === "(detached)" ? null : head;
    } else if (line.startsWith("# branch.upstream ")) status.upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        status.ahead = Number(m[1]);
        status.behind = Number(m[2]);
      }
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const parts = line.split(" ");
      const xy = parts[1] ?? "..";
      const renamed = line.startsWith("2 ");
      const path = parts.slice(renamed ? 9 : 8).join(" ");
      const oldPath = renamed ? fields[++i] : undefined;
      // With `status.renames=copies`. Its source is still there: nothing to commit or undo on that side.
      const copied = renamed && parts[8]!.startsWith("C");
      const code = xy[1] !== "." ? xy[1]! : xy[0]!;
      const change: GitFileChange = {
        path,
        status: (copied || xy[0] === "A") && code !== "D" ? "added" : renamed && code === "M" ? "renamed" : (STATUS_CODES[code] ?? "modified"),
        staged: xy[0] !== "." && xy[1] === ".",
        additions: 0,
        deletions: 0,
      };
      if (oldPath && !copied) change.oldPath = oldPath;
      status.files.push(change);
    } else if (line.startsWith("u ")) {
      status.files.push({ path: line.split(" ").slice(10).join(" "), status: "conflicted", staged: false, additions: 0, deletions: 0 });
    } else if (line.startsWith("? ") && !isDeviceName(line.slice(2))) {
      status.files.push({ path: line.slice(2), status: "untracked", staged: false, additions: 0, deletions: 0 });
    }
  }
  return status;
}

/** `git diff --numstat -z`: "a\td\tpath\0" or, for a rename, "a\td\t\0old\0new\0". */
export function parseNumstatZ(out: string): [string, number, number][] {
  const rows: [string, number, number][] = [];
  const fields = out.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f) continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(f);
    if (!m) continue;
    let path = m[3]!;
    if (!path) {
      i++; // old path
      path = fields[++i] ?? "";
    }
    rows.push([path, m[1] === "-" ? 0 : Number(m[1]), m[2] === "-" ? 0 : Number(m[2])]);
  }
  return rows;
}

function countLines(path: string): number {
  try {
    if (statSync(path).size > 2_000_000) return 0;
    const text = readFileSync(path, "utf8");
    if (text.includes("\0")) return 0;
    return text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0;
  } catch {
    return 0;
  }
}

const MAX_DIFF_BYTES = 400_000;

/** A literal pathspec also matches a directory's contents. Use a glob with only literal
 * characters, escaping the first one too so Git matches the whole name even for a plain path. */
const exactFile = (path: string) => ":(top,glob)" + path.replace(/^.|[\\*?\[]/gs, "\\$&");

/** Diff of a file (as `gitStatus` names it) against HEAD, or against the commit `since` (index + working tree), including untracked files. */
export async function gitDiff(cwd: string, path: string, { oldPath, since = "HEAD", images = false }: { oldPath?: string; since?: string; images?: boolean } = {}): Promise<GitDiff> {
  const top = await topLevel(cwd);
  const rel = await ownPath(cwd, top, path);
  // Git needs both names to see a rename. A file that comes from outside the thread's folder is new there.
  const before = oldPath ? await ownPath(cwd, top, oldPath).catch(() => rel) : rel;
  const [head, listed] = await Promise.all([
    git(top, ["rev-parse", "--verify", "HEAD"], { allowFail: true }),
    git(top, ["ls-files", "--error-unmatch", "--", exactFile(rel)], { allowFail: true }),
  ]);
  const base = since === "HEAD" ? head.stdout.trim() : since;
  let added = (listed.code !== 0 || head.code !== 0) && existsSync(join(top, rel));
  if (added && head.code === 0) {
    // Both names of a rename must be visible to Git: its old name can hold a separate new file.
    const tracked = await git(top, ["status", "--porcelain=v2", "-z", "--untracked-files=no"]);
    added = !parseStatusV2(tracked.stdout).files.some((f) => f.path === rel && f.status === "deleted");
  }
  if (added) {
    // A new file, even one edited after staging on an unborn branch: compare the working copy with an empty file.
    const result = await git(top, [...DIFF, "--no-index", "--no-color", "--", nullDevice(), rel], { allowFail: true, maxStdoutBytes: MAX_DIFF_BYTES });
    if (result.code > 1 || (result.code === 1 && !result.stdout)) throw new GitError(result.stderr.trim() || `Could not diff ${path}`);
    return asGitDiff(top, path, result, images && "disk");
  }
  const args = head.code === 0 ? [...DIFF, "-M", "--no-color", base, "--", exactFile(before), exactFile(rel)] : [...DIFF, "--no-color", "--cached", "--", exactFile(rel)];
  let result = await git(top, args, { maxStdoutBytes: MAX_DIFF_BYTES });
  let fromIndex = head.code !== 0;
  if (since === "HEAD" && !fromIndex && !result.stdout) {
    result = await git(top, [...DIFF, "-M", "--cached", "--no-color", base, "--", exactFile(before), exactFile(rel)], { maxStdoutBytes: MAX_DIFF_BYTES });
    fromIndex = true;
  }
  const patch = await asGitDiff(top, path, result, images && (fromIndex ? "commit" : "disk"));
  return base ? { ...patch, beforeCommit: base } : patch;
}

/** `images`: where the new version of an image is, when both are wanted. */
async function asGitDiff(top: string, path: string, { stdout, stdoutTruncated }: GitResult, images: "disk" | "commit" | false): Promise<GitDiff> {
  // Drop a partial line, including any partial UTF-8 character at the byte limit.
  const diff = stdoutTruncated ? stdout.slice(0, stdout.lastIndexOf("\n") + 1) : stdout;
  const binary = /^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff);
  const type = images && binary && imageType(path);
  return { path, diff, binary, ...(stdoutTruncated && { truncated: true }), ...(type && { images: await imagesOf(top, path, diff, type, images) }) };
}

/** Both versions of an image, which its diff names by their hash. Git does not have the one that is not committed. */
async function imagesOf(top: string, path: string, diff: string, type: string, from: "disk" | "commit"): Promise<GitDiff["images"]> {
  const [, before, after] = /^index (\w+)\.\.(\w+)/m.exec(diff)!;
  const committed = async (hash: string) => {
    if (/^0+$/.test(hash)) return undefined;
    const { stdout, stdoutTruncated } = await git(top, ["cat-file", "blob", hash], { maxStdoutBytes: MAX_IMAGE_BYTES, encoding: "base64", env: LOCAL_OBJECTS });
    if (stdoutTruncated) return undefined;
    // Decode only the header. Each side of a diff may have a different format.
    const mime = previewImageType(Buffer.from(stdout.slice(0, 24), "base64"), type);
    return mime && `data:${mime};base64,${stdout}`;
  };
  const onDisk = async () => /^0+$/.test(after!) ? undefined : (await readPreview(top, path).catch(() => null))?.dataUrl;
  const [old, now] = await Promise.all([committed(before!), from === "disk" ? onDisk() : committed(after!)]);
  return { before: old, after: now };
}

/** Diff of a file between two commits of the repository. */
export async function gitDiffBetween(repo: string, path: string, from: string, to: string, { oldPath = path, images = false }: { oldPath?: string; images?: boolean } = {}): Promise<GitDiff> {
  const top = await topLevel(repo);
  const r = await git(top, [...DIFF, "-M", "--no-color", from, to, "--", exactFile(oldPath), exactFile(path)], { maxStdoutBytes: MAX_DIFF_BYTES });
  return asGitDiff(top, path, r, images && "commit");
}

/**
 * Files changed since `commit`, whether committed on top of it or not. `to` reads them on a branch
 * instead of the folder (its worktree is gone).
 */
export async function changesSince(cwd: string, commit: string, to?: string): Promise<GitFileChange[]> {
  const range = to ? [commit, to] : [commit];
  const [names, counts, untracked] = await Promise.all([
    git(cwd, [...DIFF, "--name-status", "-M", "-z", ...range]),
    git(cwd, [...DIFF, "--numstat", "-M", "-z", ...range]),
    to ? null : git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const files = parseChangedFiles(names.stdout, counts.stdout);
  for (const path of untracked?.stdout.split("\0").filter((name) => name && !isDeviceName(name)) ?? []) {
    files.push({ path, status: "added", staged: false, additions: countLines(join(cwd, path)), deletions: 0 });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Match `--name-status -z` with `--numstat -z` by the new path, including renames. */
function parseChangedFiles(names: string, counts: string, limit = Infinity): GitFileChange[] {
  const lines = new Map(parseNumstatZ(counts).map(([path, additions, deletions]) => [path, { additions, deletions }]));
  const files: GitFileChange[] = [];
  const fields = names.split("\0");
  for (let i = 0; i < fields.length - 1; ) {
    if (files.length >= limit) throw new GitError("This commit changes too many files to show.");
    const code = fields[i++]![0]!;
    // A rename or a copy names both sides: the old path, then the new one.
    const oldPath = code === "R" || code === "C" ? fields[i++] : undefined;
    const path = fields[i++]!;
    files.push({ path, ...(oldPath ? { oldPath } : {}), status: STATUS_CODES[code] ?? "modified", staged: false, additions: 0, deletions: 0, ...lines.get(path) });
  }
  return files;
}

/* ------------------------------------------------------------------ */
/* Commit history                                                     */
/* ------------------------------------------------------------------ */

const MAX_HISTORY_BYTES = 1_000_000;
const MAX_HISTORY_FILES = 5000;

export interface GitHistory {
  top: string;
  head: string | null;
  /** Pathspec for a project that only covers part of the repository. */
  scope: string[];
}

/** The history of a thread, with the branch it is on: null on a detached HEAD. */
export interface ThreadHistory extends GitHistory {
  branch: string | null;
}

/** A removed worktree keeps its branch. Never read history from a folder that took its place. */
export async function gitHistory(project: string, { cwd, worktree, archivedAt }: Thread): Promise<ThreadHistory> {
  const folder = worktree ? project : cwd;
  const root = await topLevel(folder);
  const base = await realpath(folder);
  if (!inside(root, base)) throw new GitError("The project folder moved while reading its history.");
  const prefix = relative(root, base).split(sep).join("/");
  const removed = worktree && archivedAt && (cwd === project || !existsSync(worktree.path));
  const top = worktree && !removed ? await ownWorktree(project, worktree) : root;
  if (!top) throw new GitError("This folder is no longer the thread's worktree.");
  const ref = removed ? `refs/heads/${worktree.branch}` : "HEAD";
  const result = await git(top, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { env: LOCAL_OBJECTS, allowFail: true });
  if (result.code !== 0 && (removed || result.code !== 1)) throw new GitError(result.stderr.trim() || "The thread's branch is no longer available.");
  return { top, branch: removed ? worktree.branch : await currentBranch(top), head: result.stdout.trim() || null, scope: prefix ? [prefix + "/"] : [] };
}

/** The latest commits of the thread, limited to its project. */
export async function gitLog({ top, head, scope }: GitHistory): Promise<GitLogEntry[]> {
  return head ? readLog(top, 100, [head, "--", ...scope]) : [];
}

/** NUL separators keep spaces, punctuation and empty subjects unambiguous. */
async function readLog(top: string, count: number, range: string[]): Promise<GitLogEntry[]> {
  const args = [LITERAL, "log", `-${count}`, "--no-show-signature", "--no-notes", "--no-decorate", "-z", "--format=%H%x00%ct%x00%an%x00%s", ...range];
  const { stdout, stdoutTruncated } = await git(top, args, { env: LOCAL_OBJECTS, maxStdoutBytes: MAX_HISTORY_BYTES });
  if (stdoutTruncated) throw new GitError("This commit history is too large to show.");
  const fields = stdout.split("\0");
  const entries: GitLogEntry[] = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    entries.push({ hash: fields[i]!, timestamp: Number(fields[i + 1]) * 1000, author: fields[i + 2]!, subject: fields[i + 3]! });
  }
  return entries;
}

/** Commits of a branch the overview shows, and those of a branch with nothing of its own. */
const BRANCH_COMMITS = 30;
const LATEST_COMMITS = 5;

/** Where the thread's branch stands. Reads what the repository has: nothing is fetched. */
export async function gitOverview(history: ThreadHistory, worktree: ThreadWorktree | null): Promise<GitOverview> {
  const { top, branch, head, scope } = history;
  if (!head) return { branch, head, base: null, commits: [] };
  const from = worktree ? await worktreeBase(top, worktree) : await defaultBase(top, branch);
  const counts = from && (await aheadBehind(top, from.head, head, scope));
  // Two histories with nothing in common have no counts worth reading.
  const base = from && counts ? { ...from, ...counts } : null;
  const commits = base?.ahead ? await readLog(top, BRANCH_COMMITS, [`${base.head}..${head}`, "--", ...scope]) : await readLog(top, LATEST_COMMITS, [head, "--", ...scope]);
  return { branch, head, base, commits };
}

/** The base branch may have been deleted since: the thread then has none. */
async function worktreeBase(top: string, worktree: ThreadWorktree) {
  const head = await baseTip(top, worktree.baseRef);
  return head && { ref: worktree.baseRef, head };
}

/** Commits on each side of two branches. Null when they share none. */
async function aheadBehind(top: string, baseHead: string, head: string, scope: string[] = []): Promise<{ ahead: number; behind: number } | null> {
  const shared = await git(top, ["merge-base", baseHead, head], { env: LOCAL_OBJECTS, allowFail: true });
  if (shared.code !== 0) return null;
  const { stdout } = await git(top, [LITERAL, "rev-list", "--left-right", "--count", `${baseHead}...${head}`, "--", ...scope], { env: LOCAL_OBJECTS });
  return parseLeftRight(stdout);
}

/** `git rev-list --left-right --count base...head`: what only the base has, then what only the branch has. */
export function parseLeftRight(out: string): { ahead: number; behind: number } | null {
  const m = /^(\d+)\s+(\d+)\s*$/.exec(out);
  return m && { behind: Number(m[1]), ahead: Number(m[2]) };
}

const remoteNames = async (top: string) => (await git(top, ["remote"])).stdout.split("\n").map((r) => r.trim()).filter(Boolean);

/** The remote a branch goes to, by name, or by its address for a branch that follows one. Null without any. */
export async function remoteOf(top: string, branch: string | null): Promise<{ name: string; url: string } | null> {
  const setting = async (key: string) => (await git(top, ["config", "--get", key], { allowFail: true })).stdout.trim();
  const names = await remoteNames(top);
  const asked = (branch && ((await setting(`branch.${branch}.pushRemote`)) || (await setting("remote.pushDefault")) || (await setting(`branch.${branch}.remote`)))) || "";
  if (asked && !names.includes(asked) && /^[a-z+]+:\/\/|^[^@/]+@[^:/]+:/i.test(asked)) return { name: asked, url: asked };
  const name = names.includes(asked) ? asked : names.includes("origin") ? "origin" : names[0];
  if (!name) return null;
  const url = await git(top, ["remote", "get-url", "--", name], { allowFail: true });
  return { name, url: url.stdout.trim() };
}

/** Where a push of this remote goes. Fetch and push URLs can differ. */
export async function remotePushUrl(top: string, remote: { name: string; url: string }): Promise<string> {
  if (!remote.name || remote.name === remote.url) return remote.url;
  const pushed = await git(top, ["remote", "get-url", "--push", "--", remote.name], { allowFail: true });
  return pushed.stdout.trim() || remote.url;
}

/** Fetch URL of a named remote, or null when that remote is missing. */
export async function remoteUrl(top: string, name: string): Promise<string | null> {
  const result = await git(top, ["remote", "get-url", "--", name], { allowFail: true });
  return result.code === 0 ? result.stdout.trim() || null : null;
}

/** The default branch of the remote, for a thread that works in the project folder. Null when `branch` is that one. */
async function defaultBase(top: string, branch: string | null): Promise<{ ref: string; head: string } | null> {
  const names = await remoteNames(top);
  const name = names.includes("origin") ? "origin" : names[0];
  const candidates: { ref: string; full: string; short: string }[] = [];
  if (name) {
    const prefix = `refs/remotes/${name}/`;
    const named = (await git(top, ["symbolic-ref", "--quiet", `${prefix}HEAD`], { allowFail: true })).stdout.trim();
    const shorts = [named.startsWith(prefix) ? named.slice(prefix.length) : "", "main", "master"].filter(Boolean);
    candidates.push(...shorts.map((short) => ({ ref: `${name}/${short}`, full: prefix + short, short })));
  }
  candidates.push(...["main", "master"].map((short) => ({ ref: short, full: `refs/heads/${short}`, short })));
  for (const { ref, full, short } of candidates) {
    const head = (await git(top, ["show-ref", "--verify", "--hash", full], { allowFail: true })).stdout.trim();
    if (head) return short === branch ? null : { ref, head };
  }
  return null;
}

/** Resolve the first parent ourselves, so every Git version compares a merge the same way. */
async function commitRange({ top, head }: GitHistory, id: string): Promise<string[]> {
  const commit = id.toLowerCase();
  if (!head || commit.length !== head.length || !/^[a-f0-9]+$/.test(commit)) throw new GitError("Invalid commit id.");
  const options = { env: LOCAL_OBJECTS, allowFail: true, maxStdoutBytes: 512 };
  const [ancestor, parents] = await Promise.all([
    git(top, ["merge-base", "--is-ancestor", commit, head], options),
    git(top, ["rev-list", "--parents", "-1", commit, "--"], options),
  ]);
  const [actual, first] = parents.stdout.trim().split(" ");
  // Git also accepts a tag that points at a commit. Only the commit's own id is valid.
  if (ancestor.code !== 0 || parents.code !== 0 || actual !== commit) throw new GitError("This commit is not in the thread's history.");
  if (first) return [first, commit];
  // rev-list hides a shallow boundary's parents. The original commit header still names them.
  const header = await git(top, ["cat-file", "commit", commit], { env: LOCAL_OBJECTS, maxStdoutBytes: 512 });
  const parent = /^tree [a-f0-9]+\nparent ([a-f0-9]+)\n/.exec(header.stdout)?.[1];
  if (!parent) return [commit];
  const available = await git(top, ["cat-file", "-e", `${parent}^{commit}`], options);
  if (available.code !== 0) throw new GitError("The first parent of this commit is not available in this shallow clone.");
  return [parent, commit];
}

const COMMIT_DIFF = ["diff-tree", "-r", "--root", "--no-commit-id", "--no-ext-diff", "--no-textconv", "--no-color", "--submodule=short", "-M", "-l1000"];

async function changedIn({ top, scope }: GitHistory, range: string[], withCounts: boolean): Promise<GitFileChange[]> {
  const read = async (option: string) => {
    const r = await git(top, [LITERAL, ...COMMIT_DIFF, option, "-z", ...range, "--", ...scope], { env: LOCAL_OBJECTS, maxStdoutBytes: MAX_HISTORY_BYTES });
    if (r.stdoutTruncated) throw new GitError("This commit changes too many files to show.");
    return r.stdout;
  };
  const [names, counts] = await Promise.all([read("--name-status"), withCounts ? read("--numstat") : ""]);
  return parseChangedFiles(names, counts, MAX_HISTORY_FILES);
}

export async function gitCommitFiles(history: GitHistory, commit: string): Promise<GitFileChange[]> {
  return changedIn(history, await commitRange(history, commit), true);
}

export async function gitCommitDiff(history: GitHistory, commit: string, path: string, { oldPath, images }: { oldPath?: string; images?: boolean }): Promise<GitDiff> {
  const range = await commitRange(history, commit);
  // Only a changed file within the project, never a directory, arbitrary pathspec or unrelated rename source.
  const file = (await changedIn(history, range, false)).find((f) => f.path === path);
  if (!file || (oldPath !== undefined && file.oldPath !== oldPath)) throw new GitError("This file is not part of the commit.");
  const paths = file.oldPath ? [file.oldPath, path] : [path];
  const args = [...COMMIT_DIFF, "-p", "--full-index", ...range, "--", ...paths.map(exactFile)];
  const result = await git(history.top, args, { env: LOCAL_OBJECTS, maxStdoutBytes: MAX_DIFF_BYTES });
  const patch = await asGitDiff(history.top, path, result, images ? "commit" : false);
  return range.length === 2 ? { ...patch, beforeCommit: range[0] } : patch;
}

function nullDevice() {
  return process.platform === "win32" ? "NUL" : "/dev/null";
}

/* ------------------------------------------------------------------ */
/* Actions: discard, commit, merge, pull request                       */
/* ------------------------------------------------------------------ */

/** Pathspecs taken as plain names: "*" or ":" in a file name never widen what a command touches. */
const LITERAL = "--literal-pathspecs";

/** Repository root of a folder (git paths are relative to it). */
async function topLevel(cwd: string): Promise<string> {
  const top = existsSync(cwd) ? await git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true }) : null;
  if (top?.code !== 0) throw new GitError((await refusal(cwd)) ?? "This folder is not a git repository.");
  return realpath(top.stdout.replace(/\r?\n$/, ""));
}

/** A slash is the Git separator even on Windows. A backslash can be a literal filename character on Unix. */
function relativeName(path: string): string {
  const clean = sep === "\\" ? path.replace(/\\/g, "/") : path;
  if (!clean || clean.includes("\0") || /^(?:[/\\]|[a-zA-Z]:)/.test(clean) || clean.split(/[/\\]/).includes("..")) {
    throw new GitError("Invalid path");
  }
  return clean;
}

/** Validates a repo-relative path and checks that it stays inside the thread's folder. */
async function ownPath(cwd: string, top: string, path: string): Promise<string> {
  const clean = relativeName(path);
  const base = await realpath(cwd);
  // The parent folder is resolved through links: a link out of the folder is refused.
  const parent = await realpath(dirname(join(top, clean))).catch(() => resolve(top, dirname(clean)));
  if (!inside(base, join(parent, basename(clean)))) throw new GitError("This file is outside the thread's folder.");
  return clean;
}

export function inside(base: string, target: string): boolean {
  const r = relative(base, target);
  return r === "" || (!isAbsolute(r) && r !== ".." && !r.startsWith(`..${sep}`) && !r.startsWith("../"));
}

/** Changed files of the folder, as `git status` lists them, limited to the thread's folder. */
async function ownChanges(cwd: string, top: string, env?: { GIT_INDEX_FILE: string }): Promise<GitFileChange[]> {
  const status = parseStatusV2((await git(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { env })).stdout);
  const base = await realpath(cwd);
  return status.files.filter((f) => inside(base, join(top, f.path)));
}

/**
 * What a checkout of `path` would erase: the file or the link that has its name or that of one of its folders, or
 * the first file of the folder that has its name. `leaving`, the new name of a file that moved, does not count, whatever
 * its case: it goes first. For Undo all, only other paths approved for removal can go too.
 */
async function takenBy(top: string, path: string, leaving?: string, approved?: Set<string>): Promise<string | null> {
  const inode = async (file: string) => {
    const stat = await lstat(join(top, file), { bigint: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw err;
      return null;
    });
    return stat && { folder: stat.isDirectory(), id: `${stat.dev} ${stat.ino}` };
  };
  const first = leaving ? await inode(leaving) : null;
  const leaves = (file: string, id?: string) => approved?.has(file) ||
    (first?.folder === false && id === first.id && file.toLowerCase() === leaving!.toLowerCase());
  const names = path.split("/");
  for (let i = 1; i <= names.length; i++) {
    const file = names.slice(0, i).join("/");
    const found = await inode(file);
    if (!found) return null;
    if (!found.folder) return leaves(file, found.id) ? null : file;
  }
  const folders = [path];
  for (const folder of folders) {
    for (const entry of await readdir(join(top, folder), { withFileTypes: true })) {
      const file = `${folder}/${entry.name}`;
      if (entry.isDirectory()) folders.push(file);
      else if (!leaves(file, (await inode(file))?.id)) return file;
    }
  }
  return null;
}

/**
 * Puts one file back as it is in HEAD: edits undone, a new file deleted, a deleted file restored.
 * A rename is undone on both sides. Refused, with nothing changed, when another file took the name to restore.
 * Only files inside the thread's folder.
 */
export async function gitDiscard(cwd: string, path: string): Promise<void> {
  const top = await topLevel(cwd);
  const rel = await ownPath(cwd, top, path);
  const change = (await ownChanges(cwd, top)).find((f) => f.path === rel);
  if (!change) return;
  const paths = change.oldPath ? [rel, await ownPath(cwd, top, change.oldPath)] : [rel];
  const hasHead = (await git(top, ["rev-parse", "--verify", "HEAD"], { allowFail: true })).code === 0;
  const inHead = new Set<string>();
  for (const p of paths) {
    const type = hasHead ? (await git(top, ["cat-file", "-t", `HEAD:${p}`], { allowFail: true })).stdout.trim() : "";
    if (type === "tree" || (!type && (await lstat(join(top, p)).catch(() => null))?.isDirectory())) {
      throw new GitError(`${p} is a folder on one side of this change. Undo the replacement together in Git.`);
    }
    if (!type) continue;
    inHead.add(p);
    // Whatever has the name of a file that was removed came after it.
    const taken = p !== rel ? await takenBy(top, p, rel) : change.status === "deleted" && (await takenBy(top, p));
    if (taken) throw new GitError(`${taken} is now where this file was, and would be lost. Move it away, then try again: nothing was changed.`);
  }
  for (const p of paths) {
    if (inHead.has(p)) {
      await git(top, [LITERAL, "checkout", "HEAD", "--", p]);
      continue;
    }
    // Not in HEAD: unstage it if staged, then remove the file (git clean never follows links).
    if ((await git(top, [LITERAL, "ls-files", "--error-unmatch", "--", p], { allowFail: true })).code === 0) {
      await git(top, [LITERAL, "rm", "--cached", "--force", "--quiet", "--", p]);
    }
    await git(top, [LITERAL, "clean", "--force", "--quiet", "--", p]);
  }
}

/** Git can overwrite an ignored file or a whole directory in the way of a tracked path. */
async function checkObstructions(top: string, restoring: string[], approved: Set<string>) {
  for (let i = 0; i < restoring.length; i += 32) {
    const occupied = await Promise.all(restoring.slice(i, i + 32).map((path) => takenBy(top, path, undefined, approved)));
    const taken = occupied.find(Boolean);
    if (taken) throw new GitError(`${taken} would be lost while writing a tracked file. Move it away and try again. Nothing was changed.`);
  }
}

/** Drops every uncommitted change of a worktree (tracked edits and new files; ignored files stay). */
export async function gitDiscardAll(worktreePath: string): Promise<void> {
  const top = await topLevel(worktreePath);
  const [untracked, removed] = await Promise.all([
    git(top, ["ls-files", "--others", "--exclude-standard", "-z"]),
    git(top, [...DIFF, "--name-only", "--no-renames", "--diff-filter=D", "-z", "HEAD", "--"]),
  ]);
  const others = untracked.stdout.split("\0").filter(Boolean);
  if (removed.stdout) {
    // A hard reset can erase even ignored data that stands in the way of a
    // tracked file. Check every obstruction before removing the first file.
    const added = await git(top, [...DIFF, "--cached", "--name-only", "--no-renames", "--diff-filter=A", "-z", "HEAD", "--"]);
    const approved = new Set([...others, ...added.stdout.split("\0")]);
    const restoring = removed.stdout.split("\0").filter(Boolean);
    // A staged removal can have a local copy hidden behind the same name.
    for (const path of restoring) approved.delete(path);
    await checkObstructions(top, restoring, approved);
  }
  const base = await realpath(worktreePath);
  for (const path of others.filter(isDeviceName)) {
    const file = join(top, path);
    if (!inside(base, file)) continue;
    if (safeDiscardParent(top, dirname(file))) rmSync(file, { force: true });
  }
  // Use exactly the ignore rules that hid private files in Changes. A reset
  // can remove a local .gitignore or replace it with an older one.
  await git(worktreePath, ["clean", "-d", "--force", "--quiet"]);
  await git(worktreePath, ["reset", "--hard", "--quiet", "HEAD"], { timeoutMs: 120_000 });
}

/** The Windows device-name workaround must never walk through a junction or an unverified parent. */
function safeDiscardParent(top: string, parent: string): boolean {
  try {
    if (parent === top) return realpathSync(top) === top;
    return inside(top, parent) && safeDiscardParent(top, dirname(parent)) && lstatSync(parent).isDirectory() && inside(top, realpathSync(parent));
  } catch {
    return false;
  }
}

/** Runs `fn` with an empty throwaway index, removed afterwards. */
export async function withTempIndex<T>(fn: (env: { GIT_INDEX_FILE: string }) => Promise<T>): Promise<T> {
  const file = join(tmpdir(), `yume-index-${randomBytes(6).toString("hex")}`);
  try {
    return await fn({ GIT_INDEX_FILE: file });
  } finally {
    rmSync(file, { force: true });
  }
}

/** Use Git's per-worktree lock as a private index. Publish it only if the commit succeeded. */
async function withCommitIndex<T>(top: string, work: (env: { GIT_INDEX_FILE: string }) => Promise<T>): Promise<T> {
  const index = resolve(top, (await git(top, ["rev-parse", "--git-path", "index"])).stdout.trim());
  const lock = index + ".lock";
  const env = { GIT_INDEX_FILE: lock };
  const file = await open(lock, "wx").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "EEXIST") throw new GitError(readable(`Unable to create '${lock}': File exists`));
    throw err;
  });
  try {
    await file.close();
    const original = lstatSync(index, { throwIfNoEntry: false });
    if (original) {
      await copyFile(index, lock);
      // Git rechecks the bytes of entries written in the index's own clock
      // tick. Advancing its mtime here would hide a same-size edit.
      await utimes(lock, original.atime, original.mtime);
    } else await git(top, ["read-tree", "--empty"], { env });
    const result = await work(env);
    await rename(lock, index);
    return result;
  } catch (err) {
    await rm(lock, { force: true });
    throw err;
  }
}

/** Fills a throwaway index with HEAD, and these paths, named as in the index, as they are staged: gone when they are not. */
async function stageOnly(top: string, paths: string[], source: { GIT_INDEX_FILE: string }, env: { GIT_INDEX_FILE: string }) {
  const staged = (await git(top, ["ls-files", "--stage", "-z"], { env: source })).stdout.split("\0").filter(Boolean);
  const own = new Set(paths);
  const entries = staged.filter((entry) => own.has(entry.slice(entry.indexOf("\t") + 1)));
  const head = await git(top, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFail: true });
  await git(top, ["read-tree", head.code === 1 ? "--empty" : "HEAD"], { env });
  // Removed first: the new name of a file may only differ from the old one by its case.
  await git(top, ["update-index", "--force-remove", "-z", "--stdin"], { env, input: paths.join("\0") });
  await git(top, ["update-index", "-z", "--index-info"], { env, input: entries.join("\0") });
}

const shortHead = async (top: string) => (await git(top, ["rev-parse", "--short", "HEAD"])).stdout.trim();

/** Git cannot keep a file and a folder at the same path. Adding either would also
 * commit the removal of the other, even when that removal was left unchecked. */
function checkReplacements(changes: GitFileChange[], kept: Set<string>, gone: string[]) {
  const added = new Set([...kept].map((path) => path.replace(/\/$/, "")));
  const unchecked = new Set<string>();
  for (const change of changes) {
    if (change.status === "deleted") unchecked.add(change.path);
    if (change.oldPath) unchecked.add(change.oldPath);
  }
  for (const path of gone) unchecked.delete(path);
  for (const path of added) unchecked.delete(path);
  const checkParents = (path: string, others: Set<string>) => {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      const parent = path.slice(0, i);
      if (others.has(parent)) throw new GitError(`Select both ${parent} and ${path} to commit this replacement.`);
    }
  };
  for (const path of added) checkParents(path, unchecked);
  for (const path of unchecked) checkParents(path, added);
}

/**
 * Commits the given files (all changed files of the folder when omitted). Returns the new commit.
 * One taken out of git and kept on the disk (`git rm --cached`) is listed twice under its name, as deleted and as new:
 * only its removal is committed, or git would track it again. `everything` commits its content too, to lose nothing,
 * and makes no commit when HEAD already holds it all.
 */
export async function gitCommit(cwd: string, message: string, paths?: string[], { everything = false } = {}): Promise<{ commit: string; files: number }> {
  const text = message.trim();
  if (!text) throw new GitError("Write a commit message first.");
  const top = await topLevel(cwd);
  const base = await realpath(cwd);
  const { result, indexOnly } = await workingChanges(cwd);
  const changes = result.files.filter((f) => inside(base, join(top, f.path)));
  const wanted = paths ? new Set(await Promise.all(paths.map((p) => ownPath(cwd, top, p)))) : null;
  const picked = (everything ? changes : selectable(changes)).filter((f) => !wanted || wanted.has(f.path));
  if (!picked.length) throw new GitError("Nothing to commit.");
  if (picked.some((f) => f.status === "conflicted")) throw new GitError("Resolve the conflicts before committing.");
  const kept = new Set(picked.flatMap((f) => (f.status === "deleted" ? [] : [f.path])));
  const stagedOnly = new Set([...kept].filter((path) => indexOnly.has(path)));
  if (everything && stagedOnly.size) throw new GitError("Commit or unstage the edits that exist only in the index before saving this worktree.");
  // A file that came from outside the thread's folder is a new one here: its removal over there stays staged.
  const left = picked.flatMap((f) => (f.oldPath && inside(base, join(top, f.oldPath)) ? [f.oldPath] : []));
  // These only count as gone: another file, or a folder, may have taken the name since, which nobody picked.
  const gone = [...new Set([...picked.map((f) => f.path), ...left])].filter((path) => !kept.has(path));
  if (wanted) checkReplacements(changes, kept, gone);
  const made = await withCommitIndex(top, (env) => commitSelected(cwd, top, text, kept, gone, stagedOnly, everything, env));
  return { commit: await shortHead(top), files: made ? picked.length : 0 };
}

async function commitSelected(cwd: string, top: string, text: string, kept: Set<string>, gone: string[], stagedOnly: Set<string>, everything: boolean, env: { GIT_INDEX_FILE: string }) {
  const specs = [...kept, ...gone];
  // Read from stdin: a command line cannot hold hundreds of paths on Windows.
  const listed = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  // What an agent moved or removed with git itself is staged already: `add` refuses a path it finds neither on disk nor in the index.
  const index = new Set((await git(top, ["ls-files", "-z"], { env })).stdout.split("\0"));
  const onDisk = async (path: string) => (await lstat(join(top, path)).catch(() => null)) !== null;
  const existing = await Promise.all(specs.map(onDisk));
  const unstaged = specs.filter((path, i) => i < kept.size && !stagedOnly.has(path) && (index.has(path) || existing[i]));
  const retaken = existing.slice(kept.size).includes(true);
  const removed = gone.filter((path) => index.has(path));
  // Not `add`, which would take what is in a folder of that name.
  if (removed.length) await git(top, [LITERAL, "rm", "--cached", "--force", "--quiet", ...listed], { env, input: removed.join("\0"), timeoutMs: 120_000 });
  // Reads every file.
  if (unstaged.length) await git(top, [LITERAL, "add", "--all", ...listed], { env, input: unstaged.join("\0"), timeoutMs: 120_000 });
  // Without paths when nothing else is staged: git refuses them to end a merge, or for a rename that only changes the case.
  // A repository in the folder is listed as "clone/", and staged as "clone".
  const own = new Set(specs.map((path) => path.replace(/\/$/, "")));
  const staged = (await git(top, [...DIFF, "--cached", "--no-renames", "--name-only", "-z"], { env })).stdout.split("\0").filter(Boolean);
  const partial = staged.some((path) => !own.has(path));
  const merging = async () => (await git(top, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { allowFail: true })).code === 0;
  // A file taken out of git, but still as in HEAD, is back in the index: its content is saved already.
  if (everything && !staged.length && !(await merging()) && !(await ownChanges(cwd, top, env)).length) return false;
  const ownStaged = staged.filter((path) => own.has(path)).join("\0");
  if (partial && !ownStaged) throw new GitError("Nothing to commit.");
  // A program that signs may ask for a passphrase in a window: time to type it.
  const commitWith = (args: string[], opts: { input?: string; env?: Record<string, string> }) =>
    git(top, [LITERAL, "commit", "--quiet", "-m", text, ...args], { env, allowFail: true, timeoutMs: 120_000, ...opts });
  let r: GitResult;
  if (!partial) r = await commitWith([], {});
  else if ((retaken || stagedOnly.size) && !(await merging())) {
    // Given paths, git takes what is on disk under each of them, whatever took the name of one that is gone included.
    r = await withTempIndex(async (only) => {
      await stageOnly(top, [...own], env, only);
      return commitWith([], { env: only });
    });
  } else r = await commitWith(listed, { input: ownStaged });
  if (r.code !== 0) {
    const err = r.stderr.trim() || r.stdout.trim();
    if (/user\.email|user\.name|identity/i.test(err)) throw new GitError("Git does not know who you are: set user.name and user.email first.");
    throw new GitError(err || "Commit failed");
  }
  return true;
}

/** A namesake tag can make an abbreviated branch name read as "heads/main". */
async function currentBranch(repo: string): Promise<string | null> {
  const ref = (await git(repo, ["symbolic-ref", "--quiet", "HEAD"], { allowFail: true })).stdout.trim();
  return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
}

export async function checkThreadBranch(cwd: string, branch: string) {
  const current = await currentBranch(cwd);
  if (current !== branch) throw new GitError(`The worktree is on ${current ?? "a detached HEAD"}. Switch it back to ${branch} first.`);
}

/** Commit a branch is on, null when there is no such branch. */
async function branchHead(repo: string, name: string): Promise<string | null> {
  if (!existsSync(repo)) return null;
  return (await git(repo, ["show-ref", "--verify", "--hash", `refs/heads/${name}`], { allowFail: true })).stdout.trim() || null;
}

interface BranchTips {
  head: string;
  baseHead: string;
}

/** Resolve once. The count, file list, patch and action must not read different revisions of a moving ref. */
async function branchTips(repo: string, { branch, baseRef }: ThreadWorktree): Promise<BranchTips> {
  const [head, base] = await Promise.all([branchHead(repo, branch), baseTip(repo, baseRef)]);
  if (!head) throw new GitError(`The thread branch ${branch} is no longer available.`);
  if (base) return { head, baseHead: base };
  throw new GitError(`The base of this thread (${baseRef}) is no longer available.`);
}

/** Commit of the base of a thread, null once it is gone. */
async function baseTip(repo: string, baseRef: string): Promise<string | null> {
  const base = await branchHead(repo, baseRef);
  if (base) return base;
  // A thread started on a detached HEAD stores the abbreviated commit instead.
  if (!/^[0-9a-f]{12,64}$/.test(baseRef)) return null;
  const ids = (await git(repo, ["rev-parse", "--disambiguate=" + baseRef])).stdout.trim().split("\n");
  return ids.length === 1 && ids[0]?.startsWith(baseRef) ? ids[0] : null;
}

async function reviewedTips(repo: string, worktree: ThreadWorktree) {
  const own = await ownWorktree(repo, worktree);
  if (own) await checkThreadBranch(own, worktree.branch);
  return branchTips(repo, worktree);
}

const countAhead = async (repo: string, { baseHead, head }: BranchTips) =>
  Number((await git(repo, ["rev-list", "--count", `${baseHead}..${head}`])).stdout.trim());

/** Commits of the worktree branch not yet in its base branch. */
export async function branchAhead(repo: string, worktree: ThreadWorktree): Promise<number> {
  return countAhead(repo, await branchTips(repo, worktree));
}

/** Where a worktree left its base branch. What the base got since is not the thread's work. */
const forkPoint = async (repo: string, { baseHead, head }: BranchTips) => (await git(repo, ["merge-base", baseHead, head])).stdout.trim();

export async function gitBranch(repo: string, worktree: ThreadWorktree) {
  const tips = await reviewedTips(repo, worktree);
  const ahead = await countAhead(repo, tips);
  const files = ahead ? await changesSince(repo, await forkPoint(repo, tips), tips.head) : [];
  return { ...tips, ahead, base: worktree.baseRef, branch: worktree.branch, files };
}

/** The same comparison for a thread that works in the project folder, against the default branch of the remote. */
export async function gitRootBranch(project: string, thread: Thread) {
  const history = await gitHistory(project, thread);
  const from = history.head ? await defaultBase(history.top, history.branch) : null;
  if (!from || !history.head) {
    return { ahead: 0, base: from?.ref ?? "", branch: history.branch ?? "", files: [] as Awaited<ReturnType<typeof changesSince>>, ...(history.head && { head: history.head }), ...(from && { baseHead: from.head }) };
  }
  const tips = { head: history.head, baseHead: from.head };
  const ahead = await countAhead(history.top, tips);
  const files = ahead ? await scopedBranchFiles(history, await forkPoint(history.top, tips), tips.head) : [];
  return { ...tips, ahead, base: from.ref, branch: history.branch ?? "", files };
}

/** Files of a branch comparison that belong to the project. A rename across the boundary is an add or a delete here. */
async function scopedBranchFiles(history: GitHistory, from: string, to: string): Promise<GitFileChange[]> {
  const range = [from, to];
  const read = async (option: string) => {
    const r = await git(history.top, [LITERAL, ...DIFF, option, "-M", "-z", ...range, "--", ...history.scope], { env: LOCAL_OBJECTS });
    return r.stdout;
  };
  const [names, counts] = await Promise.all([read("--name-status"), read("--numstat")]);
  return clipToScope(parseChangedFiles(names, counts), history.scope);
}

function clipToScope(files: GitFileChange[], scope: string[]): GitFileChange[] {
  const prefix = scope[0];
  if (!prefix) return files;
  const kept: GitFileChange[] = [];
  for (const file of files) {
    const pathIn = file.path.startsWith(prefix);
    const oldIn = file.oldPath ? file.oldPath.startsWith(prefix) : pathIn;
    if (pathIn && oldIn) kept.push(file);
    else if (pathIn) kept.push({ path: file.path, status: "added", staged: false, additions: file.additions, deletions: 0 });
    else if (oldIn && file.oldPath) kept.push({ path: file.oldPath, status: "deleted", staged: false, additions: 0, deletions: file.deletions });
  }
  return kept;
}

/** Files changed by the commits of a worktree that its base branch does not have. */
export const committedFiles = async (repo: string, worktree: ThreadWorktree) => (await gitBranch(repo, worktree)).files;

/** What those commits did to one of them. */
export async function committedDiff(repo: string, worktree: ThreadWorktree, path: string, options?: { oldPath?: string; images?: boolean }) {
  const tips = await reviewedTips(repo, worktree);
  const beforeCommit = await forkPoint(repo, tips);
  const patch = await gitDiffBetween(repo, path, beforeCommit, tips.head, options);
  return { ...patch, beforeCommit };
}

/** Patch of a committed file of a thread in the project folder, against the default branch of the remote. */
export async function committedRootDiff(project: string, thread: Thread, path: string, options?: { oldPath?: string; images?: boolean }) {
  const history = await gitHistory(project, thread);
  const from = history.head ? await defaultBase(history.top, history.branch) : null;
  if (!from || !history.head) throw new GitError("This branch has nothing to compare with.");
  const beforeCommit = await forkPoint(history.top, { head: history.head, baseHead: from.head });
  const files = await scopedBranchFiles(history, beforeCommit, history.head);
  const file = files.find((f) => f.path === path);
  if (!file || (options?.oldPath !== undefined && file.oldPath !== options.oldPath)) throw new GitError("This file is not part of the branch.");
  const patch = await gitDiffBetween(history.top, file.path, beforeCommit, history.head, { oldPath: file.oldPath, images: options?.images });
  return { ...patch, beforeCommit };
}

export const isBranch = async (repo: string, name: string): Promise<boolean> => (await branchHead(repo, name)) !== null;

/** A merge into `base` happens in the project folder: refused when it is on another branch or has uncommitted changes. */
export async function checkMergeTarget(repo: string, base: string): Promise<void> {
  if (!(await isBranch(repo, base))) throw new GitError(`The thread started from ${base}, which is not a branch: merge it by hand.`);
  const current = await currentBranch(repo);
  if (current !== base) throw new GitError(`Your project folder is on ${current || "a detached HEAD"}. Switch it to ${base} first.`);
  // Even a clean index can belong to a merge that is still in progress.
  // Only a merge started here can safely be aborted here.
  const gitDir = (await git(repo, ["rev-parse", "--absolute-git-dir"])).stdout.replace(/\r?\n$/, "");
  const pending = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"];
  if (pending.some((name) => existsSync(join(gitDir, name)))) {
    throw new GitError("A Git operation is already in progress in the project folder. Finish it first.");
  }
  const dirty = (await git(repo, ["status", "--porcelain", "--untracked-files=no"])).stdout.trim();
  if (dirty) throw new GitError(`Your project folder has uncommitted changes. Commit or stash them first.`);
}

/**
 * Whether the folder of a worktree that git no longer knows as the thread's may hold work that was never committed.
 * Not when it is gone or empty, nor when it is what a removal left there: everything was committed before.
 */
async function mayHideWork(worktree: ThreadWorktree): Promise<boolean> {
  const { path, left } = worktree;
  if (!existsSync(path)) return false;
  const id = await folderId(path);
  if (id && left?.includes(id) && !(await hasWorktree(worktree))) return false;
  // What cannot be listed (a file, a folder without the right to read it) is not known to be empty.
  return (await readdir(path).catch(() => null))?.length !== 0;
}

/**
 * Merges a thread's branch into its base branch, in the project folder. Refuses when the project
 * folder is not ready for it, when the thread still has uncommitted changes, or when its folder is not its worktree
 * any more (something else took its place, or its `.git` is gone): nobody knows then what it had left to commit.
 * A worktree that was removed is no obstacle. On a conflict the merge is aborted: the project folder is left as it was.
 */
export async function gitMerge(repo: string, worktree: ThreadWorktree, expected?: BranchTips): Promise<{ base: string; commits: number }> {
  const base = worktree.baseRef;
  await checkMergeTarget(repo, base);
  const own = await ownWorktree(repo, worktree);
  if (!own && (await mayHideWork(worktree))) throw new GitError(`Something else took the place of this thread's worktree, or it lost its .git (${worktree.path}). Move it away, then merge again: nothing was changed.`);
  if (own) {
    await checkThreadBranch(own, worktree.branch);
    if ((await gitStatus(own)).files.length) throw new GitError("Commit or discard this thread's changes first.");
  }
  const tips = await branchTips(repo, worktree);
  if (expected && (expected.head !== tips.head || expected.baseHead !== tips.baseHead)) {
    throw new GitError("One of the branches has changed. Review the commits again before merging.");
  }
  const commits = await countAhead(repo, tips);
  if (!commits) throw new GitError(`Nothing to merge: this thread has no commits that ${base} does not have.`);
  const top = await topLevel(repo);
  const [changes, index] = await Promise.all([
    git(top, [...DIFF, "--name-status", "--no-renames", "-z", `${tips.baseHead}...${tips.head}`]),
    git(top, ["ls-files", "-z"]),
  ]);
  const tracked = new Set(index.stdout.split("\0"));
  const fields = changes.stdout.split("\0");
  const present: string[] = [];
  const added: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const path = fields[i + 1]!;
    if (tracked.has(path)) present.push(path);
    else if (fields[i] !== "D") added.push(path);
  }
  await checkObstructions(top, added, tracked);
  if ((await currentBranch(repo)) !== base || (await branchHead(repo, base)) !== tips.baseHead) {
    throw new GitError("The base branch has changed. Review the commits again before merging.");
  }
  const message = `Merge branch '${worktree.branch}' into ${base}`;
  const r = await git(repo, ["merge", "--no-ff", "--no-edit", "--no-overwrite-ignore", "-m", message, tips.head], { allowFail: true, timeoutMs: 120_000 });
  if (r.code !== 0) {
    const conflicts = (await git(repo, [...DIFF, "--name-only", "--diff-filter=U", "-z"], { allowFail: true })).stdout.split("\0").filter(Boolean);
    const aborted = (await git(repo, ["merge", "--abort"], { allowFail: true, timeoutMs: 120_000 })).code === 0;
    if (conflicts.length) {
      const shown = conflicts.slice(0, 5).join(", ") + (conflicts.length > 5 ? ` and ${conflicts.length - 5} more` : "");
      throw new GitError(`Merge conflict in ${shown}. Nothing was changed.`);
    }
    if (!aborted) {
      // Git stopped at a file it cannot replace: it has no merge to abort, and what it wrote before would block the next one.
      for (const path of added) {
        const file = join(top, path);
        if (safeDiscardParent(top, dirname(file))) await rm(file, { force: true }).catch(() => {});
      }
      const input = present.join("\0");
      await git(top, ["checkout-index", "--force", "-z", "--stdin"], { allowFail: true, input, timeoutMs: 60_000 });
    }
    const inUse = process.platform === "win32" && /unable to unlink old '(.+)'/.exec(r.stderr)?.[1];
    if (inUse) throw new GitError(`A program has ${inUse} open, so git cannot replace it. Close it, then merge again: nothing was changed.`);
    throw new GitError(r.stderr.trim() || "Merge failed. Nothing was changed.");
  }
  return { base, commits };
}

/** A folder on this computer, including a Windows drive or a UNC share. Never a host to open. */
export function localRemote(remote: string): boolean {
  const path = remote.trim();
  if (!path || path.startsWith("\\\\") || path.startsWith("//") || /^[a-zA-Z]:/.test(path)) return true;
  return !/^[a-z+]+:\/\//i.test(path) && (path.startsWith("/") || path.startsWith("./") || path.startsWith("../") || path.startsWith(".\\") || path.startsWith("..\\"));
}

/** Host and path of a repository, from a remote's URL. Null for a folder, or anything else without a web page. */
export function repoAddress(remote: string): { host: string; path: string } | null {
  if (localRemote(remote)) return null;
  let host: string;
  let path: string;
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(remote);
  if (/^[a-z+]+:\/\//i.test(remote)) {
    let url: URL;
    try {
      url = new URL(remote);
    } catch {
      return null;
    }
    if (url.protocol === "file:") return null;
    host = url.hostname;
    path = url.pathname;
  } else if (scp) {
    host = scp[1]!;
    path = scp[2]!;
  } else return null;
  path = path.replace(/^\/+/, "").replace(/\.git\/?$/, "").replace(/\/+$/, "");
  return host && path ? { host, path } : null;
}

/** Web page to open a pull request from `branch` into `base`, from a remote's URL. Null when unknown. */
export function compareUrl(remote: string, base: string, branch: string): string | null {
  const address = repoAddress(remote);
  if (!address) return null;
  const { host, path: repoPath } = address;
  const root = `https://${host}/${repoPath}`;
  const e = encodeURIComponent;
  if (/gitlab/i.test(host)) return `${root}/-/merge_requests/new?merge_request[source_branch]=${e(branch)}&merge_request[target_branch]=${e(base)}`;
  if (/bitbucket/i.test(host)) return `${root}/pull-requests/new?source=${e(branch)}&dest=${e(base)}`;
  return `${root}/compare/${base.split("/").map(e).join("/")}...${branch.split("/").map(e).join("/")}?expand=1`;
}

/** Only the exit status crosses the RPC boundary. GET and PUT both return 204 on success. */
export async function yumeStar(action: "check" | "star"): Promise<boolean> {
  const args = ["api", "--hostname", "github.com", "--silent", "-X", action === "star" ? "PUT" : "GET", "user/starred/LeVraiMattokDev/yume"];
  const result = await runTool("gh", args, process.cwd(), 5000);
  return result?.code === 0;
}

export function runTool(command: string, args: string[], cwd: string, timeoutMs = 60_000): Promise<GitResult | null> {
  if (!resolveCommand(command)) return Promise.resolve(null);
  return new Promise((done) => {
    const child = spawnCommand(command, args, {
      cwd,
      detached: process.platform !== "win32",
      env: childEnv({ GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: GitResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(result);
    };
    const timer = setTimeout(() => {
      child.removeAllListeners("close");
      // The tree, not only the direct child: on Windows a `.cmd` shim can leave the real program running.
      killTree(child.pid, "SIGKILL");
      const gone = child.exitCode === null && new Promise<void>((resolve) => child.once("exit", () => resolve()));
      const answer = () => finish({ code: STOPPED, stdout, stderr });
      if (!gone) return answer();
      void Promise.race([gone, wait(GONE_MS)]).then(answer, answer);
    }, timeoutMs);
    child.stdout?.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr?.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", () => finish(null));
    child.on("close", (code) => finish({ code: code ?? 1, stdout, stderr }));
  });
}

/**
 * Pushes a thread's branch, then opens a pull request: with the GitHub CLI when it is installed
 * and signed in (`gh pr create --fill`), else returns the remote's compare page for the browser.
 */
export async function gitPullRequest(worktree: ThreadWorktree, expectedHead?: string): Promise<{ url: string; created: boolean }> {
  const cwd = worktree.path;
  const base = worktree.baseRef;
  if (!(await isBranch(cwd, base))) throw new GitError(`The thread started from ${base}, which is not a branch.`);
  await checkThreadBranch(cwd, worktree.branch);
  const tips = await branchTips(cwd, worktree);
  if (expectedHead && expectedHead !== tips.head) throw new GitError("The branch has changed. Review the commits again before pushing.");
  if (!(await countAhead(cwd, tips))) throw new GitError("Commit your changes first: this branch has nothing new yet.");
  const remotes = await remoteNames(cwd);
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (!remote) throw new GitError("This repository has no remote to push to.");
  // The remote gets the exact commit shown to the user even if another tool moves the local branch during push.
  const pushed = await git(cwd, ["push", "--", remote, `${tips.head}:refs/heads/${worktree.branch}`], { allowFail: true, timeoutMs: 120_000 });
  if (pushed.code !== 0) throw new GitError(`Push failed: ${pushed.stderr.trim().split("\n").pop() || "unknown error"}`);
  // A push by object ID cannot set the upstream itself.
  await git(cwd, ["branch", `--set-upstream-to=refs/remotes/${remote}/${worktree.branch}`, worktree.branch], { allowFail: true });
  const gh = await runTool("gh", ["pr", "create", "--fill", "--base", base, "--head", worktree.branch], cwd, 60_000);
  const found = gh && /https?:\/\/\S+/.exec(`${gh.stdout}\n${gh.stderr}`);
  if (gh && gh.code === 0 && found) return { url: found[0], created: true };
  // An existing pull request for the branch: gh names it.
  if (gh && found && /already exists/i.test(gh.stderr)) return { url: found[0], created: false };
  const url = compareUrl((await git(cwd, ["remote", "get-url", remote])).stdout.trim(), base, worktree.branch);
  if (!url) throw new GitError("Pushed, but the remote has no web page Yume knows how to open.");
  return { url, created: false };
}

/** Editors that take `--goto`. */
const EDITORS: EditorId[] = ["code", "cursor", "windsurf"];

interface Opening {
  command: string;
  args: string[];
  /** A program of Windows with a window to show, and its arguments already quoted. */
  windows?: boolean;
}

/**
 * How to open a file: in an editor, else in the plain text one of the system, or in its folder when it is not
 * text. Never in its default app: on Windows and macOS, the one of a script runs it.
 */
export function openingOf(target: string, isText: boolean, installed: (command: string) => boolean, platform = process.platform, line?: number): Opening {
  const editor = EDITORS.find(installed);
  if (editor) return { command: editor, args: ["--goto", line ? `${target}:${line}` : target] };
  if (platform === "darwin") return { command: "open", args: [isText ? "-t" : "-R", target] };
  if (platform !== "win32") return { command: "xdg-open", args: [target] };
  if (isText) return { command: "notepad.exe", args: [`"${target}"`], windows: true };
  // With the quotes around the whole argument, Explorer opens another folder.
  return { command: "explorer.exe", args: [`/select,"${target}"`], windows: true };
}

/** Starts a program of the system and lets it live on its own. */
async function launch({ command, args, windows }: Opening, what: string): Promise<void> {
  const file = resolveCommand(command);
  if (!file) throw new GitError(`Could not open ${what}: ${command} not found`);
  // Not from the folder of the thread, which Windows would then keep from being deleted.
  const options: SpawnOptions = { detached: true, stdio: "ignore", cwd: dirname(file) };
  const child = windows ? spawn(file, args, { ...options, windowsVerbatimArguments: true }) : spawnCommand(command, args, options);
  await new Promise<void>((done, fail) => {
    child.once("error", (e) => fail(new GitError(`Could not open ${what}: ${e.message}`)));
    child.once("spawn", () => done());
  });
  child.unref();
}

/** The first editor installed on this computer. Avoids spawning `where.exe` on Windows. */
export const findEditor = (): EditorId | null => EDITORS.find((name) => Boolean(resolveCommand(name, process.env, false, { skipWhere: true }))) ?? null;

/** Opens a file of the thread in an editor, at `line` when the editor can. */
export async function openInEditor(cwd: string, path: string, line?: number): Promise<void> {
  const base = await realpath(cwd);
  const clean = relativeName(path);
  const target = await realpath(join(base, clean)).catch(() => null);
  if (!target) throw new GitError("File not found");
  if (!inside(base, target)) throw new GitError("This file is outside the thread's folder.");
  const isText = (await readPreview(base, clean).catch(() => null))?.kind === "text";
  await launch(openingOf(target, isText, (name) => Boolean(resolveCommand(name)), process.platform, line), "an editor");
}

/** How to show a folder in the file manager of the system. */
export function folderOpeningOf(target: string, platform = process.platform): Opening {
  if (platform === "win32") return { command: "explorer.exe", args: [`"${target}"`], windows: true };
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [target] };
}

/** Shows the thread's folder in the file manager of the system. */
export async function revealFolder(cwd: string): Promise<void> {
  const target = await realpath(cwd).catch(() => null);
  if (!target) throw new GitError("Folder not found");
  await launch(folderOpeningOf(target), "the folder");
}

/** Opens the thread's folder in an editor. */
export async function openFolderInEditor(cwd: string): Promise<void> {
  const target = await realpath(cwd).catch(() => null);
  if (!target) throw new GitError("Folder not found");
  const editor = findEditor();
  if (!editor) throw new GitError("No editor found (VS Code, Cursor or Windsurf)");
  await launch({ command: editor, args: [target] }, "an editor");
}
