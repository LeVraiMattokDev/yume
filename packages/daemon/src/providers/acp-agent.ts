import type { ChildProcess } from "node:child_process";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter, onEnd, spawnCommand } from "./process.ts";

/** An ACP agent's process and the JSON-RPC 2.0 connection over its standard input and output, one message per line. */

const PROTOCOL_VERSION = 1;
/** Time given to an agent to write its session down before its process is stopped. */
const SAVE_TIMEOUT_MS = 5000;

export type Json = Record<string, unknown>;

export interface AcpLaunch {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** The agent writes its session down when it closes: it gets the time to. */
  savesOnClose?: boolean;
}

/** What an agent says of a session: its id, then its modes, models and options as they stand. */
export interface AcpSession extends Json {
  sessionId: string;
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

/** Who Yume says it is. */
export interface AcpClient {
  clientVersion: string;
  clientMeta?: Json;
}

/** An agent's process, with the session it holds once it opened one. */
export class AcpAgent {
  readonly conn: AcpConnection;
  readonly exited: Promise<void>;
  /** Its answer to `initialize`. */
  about: Json | null = null;
  session: AcpSession | null = null;
  onStderr: (data: string) => void = () => {};
  private readonly child: ChildProcess;

  constructor(
    private readonly launch: AcpLaunch,
    cwd?: string,
  ) {
    const child = spawnCommand(launch.command, launch.args, {
      cwd,
      env: childEnv(launch.env),
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    this.child = child;

    let stderrTail = "";
    const conn = new AcpConnection((line) => {
      if (child.stdin?.writable) child.stdin.write(line + "\n");
    });
    this.conn = conn;
    child.stdin?.on("error", (err) => conn.close(err));
    const lines = new LineSplitter((line) => conn.handleLine(line));
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d: string) => lines.push(d));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d: string) => {
      stderrTail = (stderrTail + d).slice(-4000);
      this.onStderr(d);
    });

    this.exited = new Promise<void>((resolve) => {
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
  }

  async initialize({ clientVersion, clientMeta }: AcpClient): Promise<Json> {
    return (this.about ??= await this.conn.request<Json>("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...(clientMeta ? { _meta: clientMeta } : {}) },
      clientInfo: { name: "yume", title: "Yume", version: clientVersion },
    }));
  }

  stop() {
    const { child } = this;
    if (child.exitCode !== null || child.signalCode !== null) return;
    killTree(child.pid, "SIGTERM");
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
    }, KILL_GRACE_MS).unref();
  }

  /** Ends the process, once its session is written down. */
  async close(): Promise<void> {
    if (this.launch.savesOnClose && this.session) {
      const { sessionId } = this.session;
      const canClose = Boolean((this.about?.agentCapabilities as { sessionCapabilities?: Json } | undefined)?.sessionCapabilities?.close);
      const saved = canClose ? this.conn.request("session/close", { sessionId }).catch(() => {}) : this.exited;
      if (!canClose) this.child.stdin?.end();
      await Promise.race([saved, new Promise((resolve) => setTimeout(resolve, SAVE_TIMEOUT_MS).unref())]);
    }
    this.child.stdin?.end();
    this.stop();
    await this.exited;
  }
}

/** Checks an ACP server without opening a session or involving a project. */
export async function probeAcp<T>(launch: AcpLaunch, client: AcpClient, opts: { timeoutMs: number; cwd?: string }, check: (conn: AcpConnection, about: Json) => Promise<T>): Promise<T> {
  const agent = new AcpAgent(launch, opts.cwd);
  const timeout = setTimeout(() => {
    agent.conn.close(new Error(`${launch.command} did not answer within ${opts.timeoutMs / 1000} s.`));
    agent.stop();
  }, opts.timeoutMs).unref();
  try {
    return await check(agent.conn, await agent.initialize(client));
  } finally {
    clearTimeout(timeout);
    await agent.close();
  }
}

function exitMessage(code: number | null, signal: NodeJS.Signals | null, stderr: string) {
  const tail = stderr.trim().split("\n").slice(-3).join(" ").slice(-400);
  return `The agent stopped (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ""}`;
}
