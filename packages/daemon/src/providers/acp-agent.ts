import type { ChildProcess } from "node:child_process";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter, onEnd, spawnCommand } from "./process.ts";

/** An ACP agent's process and the JSON-RPC 2.0 connection over its standard input and output, one message per line. */

const PROTOCOL_VERSION = 1;

export type Json = Record<string, unknown>;

export interface AcpLaunch {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

export class RpcFailure extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** Line-by-line JSON-RPC connection over a process's streams. */
export class AcpConnection {
  private seq = 0;
  private readonly pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private closedError: Error | null = null;
  onNotification: (method: string, params: Json) => void = () => {};
  onRequest: (method: string, params: Json) => Promise<unknown> = async (method) => {
    throw new RpcFailure(-32601, `Unsupported method: ${method}`);
  };

  constructor(private readonly write: (line: string) => void) {}

  request<T = Json>(method: string, params: unknown): Promise<T> {
    if (this.closedError) return Promise.reject(this.closedError);
    const id = String(++this.seq);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.write(JSON.stringify({ jsonrpc: "2.0", id: Number(id), method, params }));
    });
  }

  notify(method: string, params: unknown) {
    if (!this.closedError) this.write(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }

  /** One line received from the agent. */
  handleLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let msg: Json;
    try {
      msg = JSON.parse(trimmed) as Json;
    } catch {
      return;
    }
    const id = msg.id as string | number | undefined | null;
    if (typeof msg.method === "string") {
      const params = (msg.params ?? {}) as Json;
      if (id === undefined || id === null) {
        this.onNotification(msg.method, params);
        return;
      }
      // Request from the agent: ids may be strings (agy), echo them back as-is.
      this.onRequest(msg.method, params).then(
        (result) => this.write(JSON.stringify({ jsonrpc: "2.0", id, result: result ?? null })),
        (err: unknown) => {
          const code = err instanceof RpcFailure ? err.code : -32603;
          this.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message: err instanceof Error ? err.message : String(err) } }));
        },
      );
      return;
    }
    if (id === undefined || id === null) return;
    const waiter = this.pending.get(String(id));
    if (!waiter) return;
    this.pending.delete(String(id));
    if (msg.error) {
      const e = msg.error as { code?: number; message?: string; data?: unknown };
      waiter.reject(new RpcFailure(e.code ?? -32603, e.message ?? "ACP error", e.data));
    } else waiter.resolve(msg.result);
  }

  close(error: Error) {
    this.closedError = error;
    for (const w of this.pending.values()) w.reject(error);
    this.pending.clear();
  }
}

export function openAcp(launch: AcpLaunch, cwd?: string, onStderr?: (data: string) => void) {
  const child = spawnCommand(launch.command, launch.args, {
    cwd,
    env: childEnv(launch.env),
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });

  let stderrTail = "";
  const conn = new AcpConnection((line) => {
    if (child.stdin?.writable) child.stdin.write(line + "\n");
  });
  child.stdin?.on("error", (err) => conn.close(err));
  const lines = new LineSplitter((line) => conn.handleLine(line));
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => lines.push(d));
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d: string) => {
    stderrTail = (stderrTail + d).slice(-4000);
    onStderr?.(d);
  });

  const exited = new Promise<void>((resolve) => {
    onEnd(child, (code, signal) => {
      lines.flush();
      conn.close(new Error(exitMessage(code, signal, stderrTail)));
      resolve();
    });
    child.on("error", (err) => {
      conn.close(err);
      resolve();
    });
  });
  return {
    conn,
    stop: () => stop(child),
    async close(graceMs = 0) {
      child.stdin?.end();
      if (!graceMs) stop(child);
      const timer = graceMs ? setTimeout(() => stop(child), graceMs).unref() : undefined;
      try {
        await exited;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function initialize(conn: AcpConnection, version: string, meta?: Json) {
  return conn.request<Json>("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(meta ? { _meta: meta } : {}) },
    clientInfo: { name: "yume", title: "Yume", version },
  });
}

/** Checks an ACP server without opening a session or involving a project. */
export async function probeAcp<T>(launch: AcpLaunch, opts: { clientVersion: string; clientMeta?: Json; timeoutMs: number; cwd?: string }, check: (conn: AcpConnection, init: Json) => Promise<T>): Promise<T> {
  const agent = openAcp(launch, opts.cwd);
  const timeout = setTimeout(() => {
    agent.conn.close(new Error("ACP readiness check timed out"));
    agent.stop();
  }, opts.timeoutMs).unref();
  try {
    return await check(agent.conn, await initialize(agent.conn, opts.clientVersion, opts.clientMeta));
  } finally {
    clearTimeout(timeout);
    await agent.close(1500);
  }
}

function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  killTree(child.pid, "SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
  }, KILL_GRACE_MS).unref();
}

function exitMessage(code: number | null, signal: NodeJS.Signals | null, stderr: string) {
  const tail = stderr.trim().split("\n").slice(-3).join(" ").slice(-400);
  return `The agent stopped (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ""}`;
}
