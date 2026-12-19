import { spawn as spawnRaw } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import spawn from "cross-spawn";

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
const ANSI_RE = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/** Splits a stream into lines, handling fragments and \r\n line endings. */
export class LineSplitter {
  private buffer = "";
  constructor(private readonly onLine: (line: string) => void) {}

  push(chunk: string) {
    this.buffer += chunk;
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

/** Resolves an executable in the PATH (handles PATHEXT on Windows: claude.cmd, codex.exe…). */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const isFile = (p: string) => {
    try {
      return existsSync(p) && statSync(p).isFile();
    } catch {
      return false;
    }
  };
  const exts =
    process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").map((e) => e.toLowerCase()) : [""];
  const candidates = (base: string) => (process.platform === "win32" ? ["", ...exts].map((e) => base + e) : [base]);

  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return candidates(command).find(isFile) ?? null;
  }
  for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!dir) continue;
    const found = candidates(join(dir, command)).find(isFile);
    if (found) return found;
  }
  return null;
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
 * Windows: `taskkill /T /F` (SIGTERM does not reach subprocesses).
 */
export function killTree(pid: number | undefined, signal: NodeJS.Signals = "SIGTERM") {
  if (!pid) return;
  if (process.platform === "win32") {
    const args = ["/PID", String(pid), "/T"];
    if (signal === "SIGKILL") args.push("/F");
    try {
      spawnRaw("taskkill", args, { stdio: "ignore", windowsHide: true }).on("error", () => {});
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

export function runProcess(mode: ProcessMode, opts: RunProcessOptions): Promise<ProcessResult> {
  return mode === "pty" ? runPty(opts) : runPipe(opts);
}

function runPipe(opts: RunProcessOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    let stderrTail = "";
    let aborted = false;
    const child = spawn(opts.command, opts.args, {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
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
    child.on("close", (exitCode, signal) => {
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
  const file = resolveCommand(opts.command, { ...process.env, ...opts.env }) ?? opts.command;
  return new Promise((resolve) => {
    let tail = "";
    let aborted = false;
    const term = pty.spawn(file, opts.args, {
      name: "xterm-256color",
      // Very wide: limits ConPTY (Windows) reflow of long JSON lines.
      cols: 8000,
      rows: 40,
      cwd: opts.cwd,
      env: childEnv(opts.env) as Record<string, string>,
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
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: childEnv() });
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
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, env: childEnv(), cwd });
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
