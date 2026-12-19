import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { GitDiff, GitFileChange, GitFileStatus, GitStatus, ThreadWorktree } from "@yume/protocol";
import { childEnv } from "./providers/process.ts";

export class GitError extends Error {}

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell or pager, raw output (paths may contain anything). */
export function git(cwd: string, args: string[], opts: { allowFail?: boolean; timeoutMs?: number } = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-c", "core.quotepath=off", "-c", "color.ui=false", ...args], {
      cwd,
      env: childEnv({ GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" }),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs ?? 20_000);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new GitError(`git not found: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const r = { code: code ?? 1, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") };
      if (r.code !== 0 && !opts.allowFail) reject(new GitError(r.stderr.trim() || `git ${args[0]}: code ${r.code}`));
      else resolve(r);
    });
  });
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  if (!existsSync(cwd)) return false;
  const r = await git(cwd, ["rev-parse", "--is-inside-work-tree"], { allowFail: true });
  return r.code === 0 && r.stdout.trim() === "true";
}

function slugify(s: string) {
  return (
    s
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "thread"
  );
}

/**
 * Creates an isolated worktree for a thread: `git worktree add -b yume/<slug>-<id> <dir> HEAD`.
 * The folder lives under the daemon's data folder, outside the repo: <data>/worktrees/<project>/<branch>.
 */
export async function createWorktree(opts: {
  repo: string;
  root: string;
  projectName: string;
  threadId: string;
  title: string;
}): Promise<ThreadWorktree> {
  if (!(await isGitRepo(opts.repo))) throw new GitError("This project is not a git repository: cannot create a worktree.");
  const head = await git(opts.repo, ["rev-parse", "--verify", "HEAD"], { allowFail: true });
  if (head.code !== 0) throw new GitError("The repository has no commits yet: create one before isolating a thread.");
  const baseBranch = (await git(opts.repo, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true })).stdout.trim();
  const baseRef = baseBranch && baseBranch !== "HEAD" ? baseBranch : head.stdout.trim().slice(0, 12);
  let name = `${slugify(opts.title)}-${opts.threadId.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
  const taken = await git(opts.repo, ["show-ref", "--verify", "--quiet", `refs/heads/yume/${name}`], { allowFail: true });
  if (taken.code === 0) name += `-${Date.now().toString(36)}`;
  const branch = `yume/${name}`;
  // Readable folder: <data>/worktrees/<project>/<branch>.
  const path = join(opts.root, slugify(opts.projectName), name);
  mkdirSync(dirname(path), { recursive: true });
  await git(opts.repo, ["worktree", "add", "-b", branch, path, "HEAD"], { timeoutMs: 120_000 });
  return { path, branch, baseRef };
}

/** Removes a thread's worktree (the branch is kept: work is never lost). */
export async function removeWorktree(repo: string, worktree: ThreadWorktree) {
  await git(repo, ["worktree", "remove", "--force", worktree.path], { allowFail: true });
  await git(repo, ["worktree", "prune"], { allowFail: true });
}

/** Drops a worktree Yume just made for a thread that was never saved: its folder and its branch (no work in it yet). */
export async function discardWorktree(repo: string, worktree: ThreadWorktree) {
  await removeWorktree(repo, worktree);
  await git(repo, ["branch", "-D", worktree.branch], { allowFail: true });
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

/** Full status: branch, ahead/behind, changed files with +/-. */
export async function gitStatus(cwd: string): Promise<GitStatus> {
  if (!(await isGitRepo(cwd))) return { isRepo: false, branch: null, upstream: null, ahead: 0, behind: 0, files: [], at: Date.now() };
  const [status, unstaged, staged] = await Promise.all([
    git(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]),
    git(cwd, ["diff", "--numstat", "-z"], { allowFail: true }),
    git(cwd, ["diff", "--cached", "--numstat", "-z"], { allowFail: true }),
  ]);
  const result = parseStatusV2(status.stdout);
  const counts = new Map<string, { a: number; d: number }>();
  for (const out of [unstaged.stdout, staged.stdout]) {
    for (const [path, a, d] of parseNumstatZ(out)) {
      const c = counts.get(path) ?? { a: 0, d: 0 };
      counts.set(path, { a: c.a + a, d: c.d + d });
    }
  }
  for (const f of result.files) {
    const c = counts.get(f.path);
    if (c) {
      f.additions = c.a;
      f.deletions = c.d;
    } else if (f.status === "untracked") {
      f.additions = countLines(join(cwd, f.path));
    }
  }
  return { ...result, at: Date.now() };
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
      const code = xy[1] !== "." ? xy[1]! : xy[0]!;
      const change: GitFileChange = {
        path,
        status: STATUS_CODES[code] ?? "modified",
        staged: xy[0] !== "." && xy[1] === ".",
        additions: 0,
        deletions: 0,
      };
      if (oldPath) change.oldPath = oldPath;
      status.files.push(change);
    } else if (line.startsWith("u ")) {
      status.files.push({ path: line.split(" ").slice(10).join(" "), status: "conflicted", staged: false, additions: 0, deletions: 0 });
    } else if (line.startsWith("? ")) {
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
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(f);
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

const MAX_DIFF = 400_000;

/** Diff of a file against HEAD (index + working tree), including untracked files. */
export async function gitDiff(cwd: string, path: string): Promise<GitDiff> {
  if (path.includes("\0") || path.split(/[\\/]/).includes("..")) throw new GitError("Invalid path");
  const hasHead = (await git(cwd, ["rev-parse", "--verify", "HEAD"], { allowFail: true })).code === 0;
  const tracked = (await git(cwd, ["ls-files", "--error-unmatch", "--", path], { allowFail: true })).code === 0;
  let diff: string;
  if (!tracked && existsSync(join(cwd, path))) {
    // Untracked file: diff against an empty file (code 1 = differences found).
    diff = (await git(cwd, ["diff", "--no-index", "--no-color", "--", nullDevice(), path], { allowFail: true })).stdout;
  } else {
    const args = hasHead ? ["diff", "--no-color", "HEAD", "--", path] : ["diff", "--no-color", "--cached", "--", path];
    diff = (await git(cwd, args, { allowFail: true })).stdout;
  }
  const binary = /^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff);
  if (diff.length > MAX_DIFF) diff = diff.slice(0, MAX_DIFF) + "\n... (diff truncated)";
  return { path, diff, binary };
}

function nullDevice() {
  return process.platform === "win32" ? "NUL" : "/dev/null";
}
