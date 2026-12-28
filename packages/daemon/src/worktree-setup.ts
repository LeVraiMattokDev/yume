import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ThreadWorktree } from "@yume/protocol";
import { git, GitError, ownWorktree } from "./git.ts";
import { childEnv, killTree } from "./providers/process.ts";

const OUTPUT_MAX = 6000;

/** The folder of the thread is not its worktree any more: Yume writes and runs nothing there. */
export class LostWorktree extends GitError {}

/** Real path of the worktree, checked just before something is written or run there. */
export async function worktreeTop(project: string, worktree: ThreadWorktree): Promise<string> {
  const top = await ownWorktree(project, worktree);
  if (!top) throw new LostWorktree(`${worktree.path} is not the worktree of this thread any more, so nothing was done there. If something else took its place, move it away: the worktree comes back with the next message.`);
  return top;
}

/**
 * Copies files of the project that git ignores (`.env`, a local config) into a worktree. `patterns` are paths
 * of the project folder, with `*` and `**`. A file that git does not ignore on both sides is never copied: it
 * would end up in a commit of the thread. Neither is a `.gitignore`, which could show git the others once there,
 * nor a file behind a link, which may lead out of either folder.
 * What the worktree already has stays as it is. `excluded`: files left out on purpose, for one of these reasons.
 * `problems`: what was asked for and is not there.
 */
export async function copyIgnored(project: string, worktree: ThreadWorktree, patterns: string[], signal: AbortSignal): Promise<{ copied: string[]; excluded: string[]; problems: string[] }> {
  const [from, to] = await Promise.all([topOf(project), worktreeTop(project, worktree)]);

  const files = new Set<string>();
  const excluded = new Set<string>();
  const problems = new Set<string>();
  for (const pattern of patterns) {
    signal.throwIfAborted();
    const listed = await git(project, ["ls-files", "--full-name", "--others", "--ignored", "--exclude-standard", "-z", "--", `:(glob)${pattern.replaceAll("\\", "/")}`]);
    // One that ends with a slash is another repository.
    const found = listed.stdout.split("\0").filter((file) => file && !file.endsWith("/"));
    if (!found.length) problems.add(`${pattern}: nothing there that git ignores`);
    for (const file of found) files.add(file);
  }

  // Git refuses to look behind a link of the worktree: these files are left out before it is asked.
  const reachable: string[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const reason = await inTheWay(from, to, file);
    if (reason) excluded.add(reason);
    else reachable.push(file);
  }
  signal.throwIfAborted();
  const ignored = await ignoredIn(to, reachable);

  const copied: string[] = [];
  for (const file of reachable) {
    signal.throwIfAborted();
    // Looked at again: copying the others may have taken a while.
    const reason = ignored.has(file) ? await inTheWay(from, to, file) : `${file}: not ignored in the worktree, a commit would take it`;
    if (reason) {
      excluded.add(reason);
      continue;
    }
    const target = join(to, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(from, file), target, constants.COPYFILE_EXCL).then(
      () => copied.push(file),
      (err: NodeJS.ErrnoException) => {
        if (err.code !== "EEXIST") throw err;
      },
    );
  }
  return { copied, excluded: [...excluded], problems: [...problems] };
}

const topOf = async (folder: string) => realpath((await git(folder, ["rev-parse", "--show-toplevel"])).stdout.trim());

/** The files that git ignores in a repository, whether they are there or not. A tracked one never is. */
async function ignoredIn(top: string, files: string[]): Promise<Set<string>> {
  if (!files.length) return new Set();
  // "./": a name that starts with ":" would be read as a pattern, and this command has no literal mode.
  const r = await git(top, ["check-ignore", "-z", "--stdin"], { input: files.map((file) => `./${file}`).join("\0"), allowFail: true });
  // 1: none of them.
  if (r.code > 1) throw new Error(r.stderr.trim());
  return new Set(r.stdout.split("\0").filter(Boolean).map((file) => file.slice(2)));
}

async function inTheWay(from: string, to: string, file: string): Promise<string | null> {
  // Whatever its case: Windows and macOS open it all the same.
  if (/(^|\/)\.gitignore$/i.test(file)) return `${file}: rules of git, left alone`;
  const link = (await linkOn(from, file)) ?? (await linkOn(to, file));
  if (link) return `${link}: a link, left alone`;
  return (await lstat(join(from, file))).isFile() ? null : `${file}: not a plain file`;
}

/** The first link, or Windows junction, on the way from a folder to one of its files. */
async function linkOn(root: string, file: string): Promise<string | null> {
  const names = file.split("/");
  for (let i = 1; i <= names.length; i++) {
    const path = names.slice(0, i).join("/");
    const stat = await lstat(join(root, path)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT" && err.code !== "ENOTDIR") throw err;
      return null;
    });
    if (!stat) return null;
    if (stat.isSymbolicLink()) return path;
  }
  return null;
}

/**
 * Runs a command of the project in the system's shell, as a script of package.json would be. Resolves with the end
 * of its output. No exit code: it was stopped, or did not start.
 */
export function runCommand(command: string, opts: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }): Promise<{ ok: boolean; code: number | null; output: string }> {
  return new Promise((resolve) => {
    let output = "";
    const add = (data: Buffer) => {
      output = (output + data.toString("utf8")).slice(-OUTPUT_MAX);
    };
    // Its own group on POSIX, so that a stop reaches what it started.
    const child = spawn(command, { shell: true, cwd: opts.cwd, env: childEnv(opts.env), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    const stop = () => killTree(child.pid, "SIGKILL");
    const end = (code: number | null) => {
      opts.signal.removeEventListener("abort", stop);
      resolve({ ok: code === 0, code, output: output.trim() });
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.once("error", (err) => {
      output += err.message;
      end(null);
    });
    child.once("close", end);
    opts.signal.addEventListener("abort", stop, { once: true });
    if (opts.signal.aborted) stop();
  });
}
