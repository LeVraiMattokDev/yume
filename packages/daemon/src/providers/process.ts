import { spawn as spawnRaw, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter } from "node:path";
import {
  envValue,
  expandWinVars,
  extraDirs,
  findCommand,
  mergePathLists,
  parseRegPaths,
  pathKey,
  planSpawn,
  systemTool,
  type ResolveContext,
} from "./resolve.ts";

/**
 * Launching agent CLIs.
 *
 * Two strategies behind one interface:
 * - "pipe" (default): separate stdin/stdout. Ideal for JSON streams (`claude -p --output-format stream-json`,
 *   `codex exec --json`): no echo, no line reflow (ConPTY on Windows re-wraps long lines).
 * - "pty": pseudo-terminal via node-pty. Needed for interactive CLIs (TUI) and for a future xterm.js
 *   panel; the prompt is then passed as an argument.
 */
export type ProcessMode = "pipe" | "pty";

export interface RunProcessOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Content sent on stdin, then closed (pipe mode only). */
  stdin?: string;
  signal: AbortSignal;
  /** Each complete stdout line, without line ending or ANSI sequences. */
  onLine: (line: string) => void;
  /** Raw data (stderr in pipe mode, the whole stream in pty mode). */
  onRaw?: (data: string) => void;
}

export interface ProcessResult {
  exitCode: number | null;
  signal: string | null;
  stderrTail: string;
  aborted: boolean;
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/** Splits a stream into lines, handling fragments and \r\n line endings. */
export class LineSplitter {
  private buffer = "";
  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: string) {
    this.buffer += chunk;
    // A picture is one line in hundreds of pieces: it is not gone through again at each of them.
    if (!chunk.includes("\n")) return;
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      this.onLine(line);
    }
  }

  flush() {
    if (this.buffer.length > 0) {
      const line = this.buffer.replace(/\r$/, "");
      this.buffer = "";
      this.onLine(line);
    }
  }
}

const isFile = (p: string) => {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return isStoreLink(p);
  }
};

/** The Microsoft Store installs programs as links that only Windows can follow. */
const isStoreLink = (p: string) => {
  try {
    return process.platform === "win32" && lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
};

/** Runs a Windows system tool synchronously; stdout or null. Never throws. */
function runTool(tool: string, args: string[], timeoutMs: number, verbatim = false): string | null {
  try {
    const r = spawnSync(systemTool(tool, process.env), args, { encoding: "utf8", timeout: timeoutMs, windowsHide: true, windowsVerbatimArguments: verbatim, stdio: ["ignore", "pipe", "ignore"] });
    return r.status === 0 && typeof r.stdout === "string" ? r.stdout : null;
  } catch {
    return null;
  }
}

function resolveContext(env: NodeJS.ProcessEnv, opts?: { skipWhere?: boolean }): ResolveContext {
  return {
    platform: process.platform,
    env,
    isFile,
    home: homedir(),
    where: opts?.skipWhere ? undefined : (name) => runTool("where.exe", [name], 3000),
  };
}

/** Command line arguments to query User and System PATH from the Windows registry in UTF-8. */
function registryCmdArgs(): string[] {
  const [chcp, reg] = ["chcp.com", "reg.exe"].map((tool) => `"${systemTool(tool, process.env)}"`);
  const read = (key: string) => `${reg} query "${key}" /v Path`;
  const both = `${read("HKCU\\Environment")} & ${read("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment")}`;
  return ["/d", "/s", "/c", `"${chcp} 65001>nul & ${both}"`];
}

/** The System PATH then the User PATH, as Windows orders them. In UTF-8, or reg.exe loses the accents of a folder. */
function registryPaths(): string[] {
  const out = runTool("cmd.exe", registryCmdArgs(), 3000, true);
  return out ? parseRegPaths(out).reverse() : [];
}

let pathReadAt = 0;

/**
 * Adds common install directories that exist (npm, nvm, volta, ~/.local/bin...) to `process.env.PATH`
 * synchronously without spawning `reg.exe`. Never throws.
 */
export function augmentPathLocal() {
  try {
    const platform = process.platform;
    const key = pathKey(process.env, platform);
    const ctx = resolveContext(process.env, { skipWhere: true });
    const extras = extraDirs(ctx).filter((d) => existsSync(d)).join(delimiter);
    process.env[key] = mergePathLists([process.env[key], extras], platform);
  } catch {
    // keep the inherited PATH
  }
}

/**
 * On Windows, reads the User and System PATH from the registry asynchronously (3000 ms timeout),
 * merges them into `process.env.PATH`, and clears stale miss entries from the command cache.
 * No-op on non-Windows platforms. Never throws.
 */
export function augmentPathRegistryAsync(): Promise<boolean> {
  if (process.platform !== "win32") {
    pathReadAt = Date.now();
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    let changed = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pathReadAt = Date.now();
      resolve(changed);
    };
    let child: ChildProcess;
    try {
      child = spawnRaw(systemTool("cmd.exe", process.env), registryCmdArgs(), {
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      pathReadAt = Date.now();
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already exited
      }
      finish();
    }, 3000);
    timer.unref?.();
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => {
      out += d;
    });
    child.on("error", finish);
    child.on("close", (code) => {
      if (code === 0 && out) {
        try {
          const platform = process.platform;
          const key = pathKey(process.env, platform);
          const before = process.env[key];
          const lists: (string | null | undefined)[] = [before];
          for (const list of parseRegPaths(out).reverse()) lists.push(expandWinVars(list, process.env));
          const merged = mergePathLists(lists, platform);
          if (merged !== before) {
            process.env[key] = merged;
            changed = true;
            for (const [k, v] of resolved) {
              if (!v.path) resolved.delete(k);
            }
          }
        } catch {
          // keep the inherited PATH
        }
      }
      finish();
    });
  });
}

/**
 * Completes `process.env.PATH` at startup, and when a command is missing: on Windows with the User and
 * System PATH from the registry (the desktop app may start the daemon with a partial PATH), then everywhere
 * with the usual install directories that exist (npm, nvm, volta, ~/.local/bin...). Never throws.
 */
export function augmentPath() {
  pathReadAt = Date.now();
  try {
    const platform = process.platform;
    const key = pathKey(process.env, platform);
    const lists: (string | null | undefined)[] = [process.env[key]];
    if (platform === "win32") for (const list of registryPaths()) lists.push(expandWinVars(list, process.env));
    const ctx = resolveContext(process.env, { skipWhere: true });
    lists.push(extraDirs(ctx).filter((d) => existsSync(d)).join(delimiter));
    process.env[key] = mergePathLists(lists, platform);
  } catch {
    // keep the inherited PATH
  }
}

const RESOLVE_CACHE_MAX = 256;
const RESOLVE_MISS_TTL_MS = 30_000;
const resolved = new Map<string, { path: string | null; at: number }>();

function cacheResolved(key: string, entry: { path: string | null; at: number }) {
  resolved.delete(key);
  resolved.set(key, entry);
  while (resolved.size > RESOLVE_CACHE_MAX) {
    const oldest = resolved.keys().next().value;
    if (oldest === undefined) break;
    resolved.delete(oldest);
  }
}

/**
 * Resolves an executable to an absolute path: PATH, common install directories, then `where.exe`
 * on Windows (only .exe/.cmd/.bat/.com there). Results are cached (bounded to 256 entries); misses
 * expire after 30 s and `fresh` re-resolves (provider detection), so a CLI installed while Yume runs
 * is found, also in a folder its installer has just added to the PATH. Pass `opts.skipWhere` to skip
 * spawning `where.exe` and avoid blocking on misses.
 */
export function resolveCommand(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  fresh = false,
  opts?: { skipWhere?: boolean },
): string | null {
  const cacheKey = `${command}\0${envValue(env, "PATH", process.platform) ?? ""}`;
  const hit = resolved.get(cacheKey);
  if (!fresh && hit && (hit.path ? isFile(hit.path) : Date.now() - hit.at < RESOLVE_MISS_TTL_MS)) {
    resolved.delete(cacheKey);
    resolved.set(cacheKey, hit);
    return hit.path;
  }
  let path = findCommand(command, resolveContext(env, opts));
  if (!path && !opts?.skipWhere && pathReadAt && Date.now() - pathReadAt > RESOLVE_MISS_TTL_MS) {
    augmentPath();
    path = findCommand(command, resolveContext(env, opts));
  }
  // Do not cache a skipWhere miss under the same key, so a later full lookup can still check where.exe.
  if (path || !opts?.skipWhere) cacheResolved(cacheKey, { path, at: Date.now() });
  return path;
}

/** The path of a command that has to be there. Its bare name would do on Windows too, but any folder it runs in could then stand in for it. */
function requireCommand(command: string, env: NodeJS.ProcessEnv): string {
  const file = resolveCommand(command, env);
  if (!file) throw new Error(`"${command}" is not installed on the computer that runs Yume, or not in its PATH`);
  return file;
}

/**
 * The one way to launch an agent CLI. Resolves the command, then on Windows unwraps npm `.cmd`
 * shims into `node <script>` or goes through `cmd.exe /d /s /c` for other batch files (Node refuses
 * to spawn them directly). Always `windowsHide`. Throws when the command is not installed. Defaults to `childEnv()`.
 */
export function spawnCommand(command: string, args: string[], options: SpawnOptions = {}): ChildProcess {
  const env = options.env ?? childEnv();
  const file = requireCommand(command, env);
  const plan = planSpawn(file, args, {
    platform: process.platform,
    env,
    isFile,
    readFile: readText,
    findNode: () => resolveCommand("node", env),
  });
  const child = spawnRaw(plan.command, plan.args, { ...options, env, windowsHide: true, windowsVerbatimArguments: plan.verbatim });
  // An agent may stop before it read everything: its exit tells. Unheard, this error would end the daemon.
  child.stdin?.on("error", () => {});
  return child;
}

/** Common CLI environment: UTF-8 everywhere, no colors or pager (JSON output). */
export function childEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...process.env,
    FORCE_COLOR: "0",
    NO_COLOR: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    LANG: process.env.LANG && /utf-?8/i.test(process.env.LANG) ? process.env.LANG : "C.UTF-8",
    GIT_PAGER: "cat",
    PAGER: "cat",
    ...extra,
  };
}

/**
 * Stops a process and all its descendants.
 * POSIX: the CLI runs in its own group (detached) → signal the whole group.
 * Windows: `taskkill /T /F` whatever the signal (console CLIs ignore a graceful taskkill, and
 * SIGTERM does not reach subprocesses).
 */
export function killTree(pid: number | undefined, signal: NodeJS.Signals = "SIGTERM") {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      spawnRaw(systemTool("taskkill.exe", process.env), ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      // process already exited
    }
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // process already exited
    }
  }
}

/** Delay between graceful and forced shutdown. */
export const KILL_GRACE_MS = 1500;

/** Time to read the last words of a process that exited. */
const LAST_WORDS_MS = 1000;

/**
 * Calls `end` once a process is over: when its output is read to the end, or soon after it exited, since a
 * program it left running (a dev server) may hold that output open for hours. What that one writes is dropped.
 */
export function onEnd(child: ChildProcess, end: (code: number | null, signal: NodeJS.Signals | null) => void) {
  let timer: NodeJS.Timeout | undefined;
  const over = (code: number | null, signal: NodeJS.Signals | null) => {
    clearTimeout(timer);
    child.off("close", over);
    end(code, signal);
    for (const stream of [child.stdout, child.stderr]) stream?.removeAllListeners("data").resume();
  };
  child.on("close", over);
  child.on("exit", (code, signal) => (timer = setTimeout(over, LAST_WORDS_MS, code, signal)));
}

export function runProcess(mode: ProcessMode, opts: RunProcessOptions): Promise<ProcessResult> {
  return mode === "pty" ? runPty(opts) : runPipe(opts);
}

function runPipe(opts: RunProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    let stderrTail = "";
    let aborted = false;
    const child = spawnCommand(opts.command, opts.args, {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      stdio: ["pipe", "pipe", "pipe"],
      // Dedicated process group (POSIX) so the whole tree can be stopped.
      detached: process.platform !== "win32",
    });

    const stdout = new LineSplitter((line) => opts.onLine(stripAnsi(line)));
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => stdout.push(d));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      stderrTail = (stderrTail + d).slice(-4000);
      opts.onRaw?.(d);
    });

    const onAbort = () => {
      aborted = true;
      // Windows: no reliable SIGINT → stop the tree directly.
      killTree(child.pid, process.platform === "win32" ? "SIGTERM" : "SIGINT");
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
      }, KILL_GRACE_MS).unref();
    };
    if (opts.signal.aborted) onAbort();
    opts.signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      opts.signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    onEnd(child, (exitCode, signal) => {
      opts.signal.removeEventListener("abort", onAbort);
      stdout.flush();
      resolve({ exitCode, signal, stderrTail, aborted });
    });

    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
    else child.stdin?.end();
  });
}

async function runPty(opts: RunProcessOptions): Promise<ProcessResult> {
  const pty = await import("node-pty").catch((err: unknown) => {
    throw new Error(`node-pty unavailable (${String(err)}). Restart the daemon without --pty.`);
  });
  const env = childEnv(opts.env);
  const file = requireCommand(opts.command, env);
  // ConPTY runs batch files itself; unwrapping npm shims still avoids cmd.exe re-parsing the prompt.
  const plan = planSpawn(file, opts.args, { platform: process.platform, env, isFile, readFile: readText, findNode: () => resolveCommand("node", env) });
  const [ptyFile, ptyArgs] = plan.verbatim ? [file, opts.args] : [plan.command, plan.args];
  return new Promise((resolve) => {
    let tail = "";
    let aborted = false;
    const term = pty.spawn(ptyFile, ptyArgs, {
      name: "xterm-256color",
      // Very wide: limits ConPTY (Windows) reflow of long JSON lines.
      cols: 8000,
      rows: 40,
      cwd: opts.cwd,
      env: env as Record<string, string>,
    });
    const lines = new LineSplitter((line) => {
      const clean = stripAnsi(line).trim();
      if (clean) opts.onLine(clean);
    });
    term.onData((d) => {
      tail = (tail + d).slice(-4000);
      opts.onRaw?.(d);
      lines.push(d);
    });
    const onAbort = () => {
      aborted = true;
      term.write("\x03");
      setTimeout(() => {
        killTree(term.pid, "SIGKILL");
        term.kill();
      }, KILL_GRACE_MS).unref();
    };
    if (opts.signal.aborted) onAbort();
    opts.signal.addEventListener("abort", onAbort, { once: true });
    term.onExit(({ exitCode, signal }) => {
      opts.signal.removeEventListener("abort", onAbort);
      lines.flush();
      resolve({ exitCode, signal: signal ? String(signal) : null, stderrTail: stripAnsi(tail), aborted });
    });
  });
}

/**
 * A CLI's help text: stdout and stderr combined, whatever the exit code
 * (Go CLIs print their help on stderr).
 */
export function captureHelp(command: string, args = ["--help"], timeoutMs = 8000): Promise<string | null> {
  if (!resolveCommand(command)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawnCommand(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => {
      killTree(child.pid, "SIGKILL");
      resolve(out || null);
    }, timeoutMs);
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", (d: string) => (out = (out + d).slice(0, 200_000)));
    }
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out || null);
    });
  });
}

/** Runs a short command and returns its stdout (null on failure or timeout). */
export function captureOutput(command: string, args: string[], timeoutMs = 4000, cwd?: string): Promise<string | null> {
  if (!resolveCommand(command)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = spawnCommand(command, args, { stdio: ["ignore", "pipe", "ignore"], cwd });
    let out = "";
    const timer = setTimeout(() => {
      killTree(child.pid, "SIGKILL");
      resolve(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out : null);
    });
  });
}

/** Reads a CLI's version (`<cmd> --version`), with a timeout. */
export async function readVersion(command: string, args = ["--version"], timeoutMs = 4000): Promise<string | null> {
  const out = await captureOutput(command, args, timeoutMs);
  return out?.trim().split("\n")[0]?.trim() || null;
}
