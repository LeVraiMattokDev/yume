import { spawn as spawnRaw, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { release } from "node:os";
import { MAX_TERMINAL_SLOTS, type TerminalSession, type TerminalSummary } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import { fileId } from "./file-id.ts";
import { childEnv, killTree, resolveCommand } from "./providers/process.ts";
import { systemTool } from "./providers/resolve.ts";
import { newId } from "./store.ts";
import type { EventBus } from "./turns.ts";

const BACKLOG_MAX = 256 * 1024;

interface Backend {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

interface Live {
  session: Omit<TerminalSession, "backlog" | "sizes"> & { slot: number };
  folder: string;
  backlog: Backlog;
  backend: Backend;
}

interface BacklogPart {
  cols: number;
  rows: number;
  chunks: string[];
  head: number;
  length: number;
}

/** What a terminal printed last, in one part for each size it had: drawn at another one, its history is a jumble. */
export class Backlog {
  private readonly parts: BacklogPart[];
  private total = 0;

  constructor(cols: number, rows: number) {
    this.parts = [{ cols, rows, chunks: [], head: 0, length: 0 }];
  }

  add(data: string) {
    if (!data) return;
    const last = this.parts.at(-1)!;
    const prevIdx = last.chunks.length - 1;
    if (prevIdx >= last.head && last.chunks[prevIdx]!.length < 1024 && data.length < 1024) {
      last.chunks[prevIdx] += data;
    } else {
      last.chunks.push(data);
    }
    last.length += data.length;
    this.total += data.length;
    let extra = this.total - BACKLOG_MAX;
    while (extra > 0) {
      const first = this.parts[0]!;
      const chunk = first.chunks[first.head]!;
      // The buffer counts UTF-16 code units. Trim both halves of a character together.
      if (extra < chunk.length && /[\uDC00-\uDFFF]/.test(chunk[extra]!)) extra++;
      if (chunk.length <= extra) {
        extra -= chunk.length;
        first.length -= chunk.length;
        this.total -= chunk.length;
        first.chunks[first.head] = "";
        first.head++;
        if (first.length === 0) {
          this.parts.shift();
        } else if (first.head >= 64 && first.head * 2 >= first.chunks.length) {
          first.chunks.splice(0, first.head);
          first.head = 0;
        }
      } else {
        first.chunks[first.head] = chunk.slice(extra);
        first.length -= extra;
        this.total -= extra;
        extra = 0;
      }
    }
  }

  get size() {
    const { cols, rows } = this.parts.at(-1)!;
    return { cols, rows };
  }

  /** Whether the size changed. */
  resize(cols: number, rows: number): boolean {
    const last = this.parts.at(-1)!;
    if (last.cols === cols && last.rows === rows) return false;
    if (!last.length) this.parts.pop();
    this.parts.push({ cols, rows, chunks: [], head: 0, length: 0 });
    return true;
  }

  read(): Pick<TerminalSession, "backlog" | "sizes"> {
    const data = this.parts.map((part) => {
      if (part.length === 0) return "";
      if (part.head === 0 && part.chunks.length === 1) return part.chunks[0]!;
      const joined = (part.head === 0 ? part.chunks : part.chunks.slice(part.head)).join("");
      part.chunks = [joined];
      part.head = 0;
      return joined;
    });
    return {
      backlog: data.length === 1 ? data[0]! : data.join(""),
      sizes: this.parts.map(({ cols, rows, length }) => ({ cols, rows, length })),
    };
  }
}

type PtyModule = typeof import("node-pty");

/** A shell keeps its original working directory when another folder takes its name. */
export function terminalFolder(cwd: string) {
  const stat = statSync(cwd, { bigint: true, throwIfNoEntry: false });
  if (!stat?.isDirectory()) throw new RpcError("conflict", `Folder not found: ${cwd}`);
  return `${stat.dev} ${fileId(stat)}`;
}

function folderChanged() {
  return new RpcError("conflict", "Terminal folder changed. Restore the original folder or stop its terminals before opening a new one.");
}

/** Default shell of the daemon's machine. */
export function defaultShell(): { file: string; args: string[] } {
  if (process.env.YUME_SHELL) return { file: process.env.YUME_SHELL, args: [] };
  if (process.platform === "win32") {
    const pwsh = resolveCommand("pwsh.exe") ?? resolveCommand("powershell.exe");
    return { file: pwsh ?? process.env.COMSPEC ?? systemTool("cmd.exe", process.env), args: pwsh ? ["-NoLogo"] : [] };
  }
  const shell = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
  return { file: shell, args: [] };
}

/**
 * Built-in terminals: one shell per slot, started in the thread's working folder (root or worktree).
 * node-pty when available (Unix PTY on Linux and macOS, ConPTY on Windows); otherwise a "pipe" fallback (plain stdin/stdout).
 * Output is broadcast as `terminal.data` events and kept in memory to redraw the terminal.
 */
export class TerminalManager {
  private readonly terminals = new Map<string, Live>();
  private pty: PtyModule | null | undefined;
  private stopped = false;

  constructor(
    private readonly bus: EventBus,
    private readonly opts: { disablePty?: boolean } = {},
  ) {}

  private async loadPty(): Promise<PtyModule | null> {
    if (this.pty !== undefined) return this.pty;
    if (this.opts.disablePty) return (this.pty = null);
    try {
      const mod = (await import("node-pty")) as PtyModule & { default?: PtyModule };
      this.pty = typeof mod.spawn === "function" ? mod : (mod.default ?? null);
    } catch {
      this.pty = null;
    }
    return this.pty;
  }

  get(terminalId: string) {
    return this.terminals.get(terminalId);
  }

  /** Discover live shells without starting, resizing or reading the history of any of them. */
  list(threadId: string): TerminalSummary[] {
    const sessions: TerminalSummary[] = [];
    for (const { session } of this.terminals.values()) {
      if (session.threadId !== threadId) continue;
      const { slot, terminalId, shell } = session;
      sessions.push({ slot, terminalId, shell });
    }
    return sessions.sort((a, b) => a.slot - b.slot);
  }

  /** Opens a thread's slot or reattaches to the existing shell with its history. */
  async open(threadId: string, cwd: string, cols: number, rows: number, slot = 1, expectedTerminalId?: string | null, folder = terminalFolder(cwd)): Promise<TerminalSession> {
    if (!Number.isInteger(slot) || slot < 1 || slot > MAX_TERMINAL_SLOTS) throw new RangeError("Invalid terminal slot");
    // Nothing may yield between checking for an existing shell and recording a new one.
    const pty = await this.loadPty();
    if (this.stopped) throw new RpcError("conflict", "The terminal service is shutting down");
    if (folder !== terminalFolder(cwd)) throw folderChanged();
    let current: Live | undefined;
    for (const live of this.terminals.values()) {
      if (live.session.threadId !== threadId) continue;
      if (live.session.cwd !== cwd || live.folder !== folder) throw folderChanged();
      if (live.session.slot === slot) current = live;
    }
    if (expectedTerminalId !== undefined && expectedTerminalId !== (current?.session.terminalId ?? null)) {
      throw new RpcError("conflict", "Terminal changed. Refresh the terminal list and try again.");
    }
    if (current) {
      this.resize(current.session.terminalId, cols, rows);
      return { ...current.session, ...current.backlog.read() };
    }
    const terminalId = newId("term");
    const shell = defaultShell();
    const env = childEnv({ TERM: "xterm-256color", COLORTERM: "truecolor", YUME_THREAD_ID: threadId });
    // The terminal is meant for color: drop the color-disabling settings imposed on agents.
    delete env.NO_COLOR;
    delete env.FORCE_COLOR;

    let live!: Live;
    const onData = (data: string) => {
      if (!this.terminals.has(terminalId)) return;
      live.backlog.add(data);
      this.bus.publish({ type: "terminal.data", threadId, terminalId, data, size: live.backlog.size });
    };
    const onExit = (exitCode: number | null) => {
      if (!this.terminals.delete(terminalId)) return;
      this.bus.publish({ type: "terminal.exit", threadId, terminalId, exitCode });
    };

    let backend: Backend | undefined;
    let kind: TerminalSession["backend"] = "pipe";
    if (pty) {
      try {
        const term = pty.spawn(shell.file, shell.args, { name: "xterm-256color", cols, rows, cwd, env: env as Record<string, string> });
        term.onData(onData);
        term.onExit(({ exitCode }) => onExit(exitCode));
        backend = {
          write: (d) => term.write(d),
          resize: (c, r) => {
            try {
              term.resize(c, r);
            } catch {
              // terminal already closed
            }
          },
          kill: () => {
            killTree(term.pid, "SIGKILL");
            try {
              term.kill();
            } catch {
              // already exited
            }
          },
        };
        kind = "pty";
      } catch {
        // A missing helper or a refused spawn still leaves a usable shell.
      }
    }
    if (!backend) {
      backend = this.spawnPipe(shell, cwd, env, onData, onExit);
      kind = "pipe";
    }

    const windowsBuild = kind === "pty" && process.platform === "win32" ? Number(release().split(".")[2]) : undefined;
    live = { session: { terminalId, threadId, slot, cwd, backend: kind, windowsBuild, shell: shell.file }, folder, backlog: new Backlog(cols, rows), backend };
    this.terminals.set(terminalId, live);
    if (kind === "pipe") onData("\x1b[2m(basic terminal: node-pty unavailable, no full-screen programs)\x1b[0m\r\n");
    return { ...live.session, ...live.backlog.read() };
  }

  private spawnPipe(
    shell: { file: string; args: string[] },
    cwd: string,
    env: NodeJS.ProcessEnv,
    onData: (d: string) => void,
    onExit: (code: number | null) => void,
  ): Backend {
    const args = process.platform === "win32" ? shell.args : [...shell.args, "-i"];
    const child: ChildProcess = spawnRaw(shell.file, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    // Both UTF-8 characters and CRLF can span reads. Each stream has its own decoder.
    for (const stream of [child.stdout, child.stderr]) {
      let afterCR = false;
      stream?.setEncoding("utf8").on("data", (text: string) => {
        const split = afterCR && text.startsWith("\n");
        afterCR = text.endsWith("\r");
        onData((split ? "\n" : "") + text.slice(split ? 1 : 0).replace(/\r?\n/g, "\r\n"));
      });
    }
    const report = (error: Error) => onData(`\r\n[shell] ${error.message}\r\n`);
    child.stdin?.on("error", report);
    child.on("error", (e) => {
      report(e);
      onExit(null);
    });
    child.on("close", (code) => onExit(code));
    let line = "";
    let afterReturn = false;
    return {
      // Minimal local echo and line editing (no TTY to do it for us).
      write: (d) => {
        if (!child.stdin?.writable) throw new Error("Terminal closed");
        let echo = "";
        for (const ch of d) {
          const paired = afterReturn && ch === "\n";
          afterReturn = ch === "\r";
          if (paired) continue;
          if (ch === "\r" || ch === "\n") {
            echo += "\r\n";
            child.stdin.write(line + "\n");
            line = "";
          } else if (ch === "\x7f" || ch === "\b") {
            if (line) {
              line = line.replace(/.$/u, "");
              echo += "\b \b";
            }
          } else if (ch === "\x03") {
            line = "";
            echo += "^C\r\n";
            // Interrupts commands started by the shell, not the shell itself.
            if (child.pid && process.platform !== "win32") spawnRaw("pkill", ["-INT", "-P", String(child.pid)], { stdio: "ignore" }).on("error", () => {});
          } else if (ch >= " " || ch === "\t") {
            line += ch;
            echo += ch;
          }
        }
        if (echo) onData(echo);
      },
      resize: () => {},
      kill: () => killTree(child.pid, "SIGKILL"),
    };
  }

  write(terminalId: string, data: string) {
    const t = this.terminals.get(terminalId);
    if (!t) throw new Error("Terminal closed");
    if (terminalFolder(t.session.cwd) !== t.folder) throw folderChanged();
    t.backend.write(data);
  }

  resize(terminalId: string, cols: number, rows: number) {
    const t = this.terminals.get(terminalId);
    if (!t?.backlog.resize(cols, rows)) return;
    // The last viewer to open or resize drives the shell. Others follow, even before the next write.
    t.backend.resize(cols, rows);
    this.bus.publish({ type: "terminal.data", threadId: t.session.threadId, terminalId, data: "", size: t.backlog.size });
  }

  close(terminalId: string) {
    const t = this.terminals.get(terminalId);
    if (!t) return;
    this.terminals.delete(terminalId);
    t.backend.kill();
    this.bus.publish({ type: "terminal.exit", threadId: t.session.threadId, terminalId, exitCode: null });
  }

  closeThread(threadId: string) {
    for (const [id, t] of this.terminals) if (t.session.threadId === threadId) this.close(id);
  }

  /** Final shutdown. An open may still be waiting on the thread lock or loading node-pty. */
  closeAll() {
    this.stopped = true;
    for (const id of [...this.terminals.keys()]) this.close(id);
  }
}
