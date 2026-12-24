import type { ChildProcess } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ExecutionMode, McpServerConfig, ToolCategory, TurnUsage } from "@yume/protocol";
import { FREE_TOOLS } from "../mcp/free-tools.ts";
import { truncate } from "./cli-provider.ts";
import { editsStayIn, isAgentFile } from "./edits.ts";
import { acpModelOption, acpModels } from "./models.ts";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter, onEnd, spawnCommand } from "./process.ts";
import { editDiff, pathFrom, short, shortPath, unifiedDiff } from "./tools.ts";
import { readTokens } from "./tokens.ts";
import { promptWithAttachments, withContext, type ProviderEvent, type StoredAttachment, type TurnContext } from "./types.ts";

/*
 * ACP (Agent Client Protocol) client: JSON-RPC 2.0 over the agent's standard input/output, one message per line.
 * Used for Antigravity (`agy acp`), Gemini CLI (`gemini --acp`) and Cursor (`cursor-agent acp`).
 *
 * Compared with each CLI's "headless" mode, ACP brings all at once:
 *   - per-session MCP server injection (`session/new { mcpServers }`), without touching the global config;
 *   - interactive approvals (`session/request_permission` → Allow/Deny card in Yume);
 *   - inline images, session resume, and choosing mode and model through dedicated methods.
 * One process is launched per turn; the agent's session is resumed on the next turn (`session/resume` or `session/load`).
 */

const PROTOCOL_VERSION = 1;
/** Time given to the agent to finish cleanly after `session/cancel`. */
const CANCEL_TIMEOUT_MS = 5000;
const MAX_INLINE_IMAGE = 10 * 1024 * 1024;

type Json = Record<string, unknown>;

export interface AcpLaunch {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

class RpcFailure extends Error {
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

/* ------------------------------------------------------------------ */
/* Translating `session/update` notifications                          */
/* ------------------------------------------------------------------ */

const KIND_CATEGORY: Record<string, ToolCategory> = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  search: "search",
  execute: "command",
  fetch: "web",
  think: "plan",
  switch_mode: "plan",
};

const KIND_VERB: Record<string, string> = {
  read: "Read",
  edit: "Edit",
  delete: "Delete",
  move: "Move",
  search: "Search",
  execute: "Run",
  fetch: "Fetch",
  think: "Think",
};

/** How a call reads in the thread. */
interface CallTitle {
  name: string;
  title: string;
  category: ToolCategory;
}

interface ToolState extends CallTitle {
  /** The call as told so far: after its announcement, an agent only sends what changed. */
  call: Json;
  done: boolean;
}

/** Turns ACP `session/update` into Yume events. No network state: testable on its own. */
export class AcpUpdateMapper {
  private readonly tools = new Map<string, ToolState>();
  private readonly compactions = new Set<string>();
  private compacting = false;
  private window = "";
  usage: TurnUsage = {};

  constructor(
    private readonly cwd: string,
    private readonly emit: (e: ProviderEvent) => void,
  ) {}

  apply(update: Json) {
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const text = blockText(update.content);
        if (text) this.emit({ type: "text.delta", text });
        return;
      }
      case "agent_thought_chunk": {
        const text = blockText(update.content);
        if (text) this.emit({ type: "reasoning.delta", text });
        return;
      }
      case "tool_call":
      case "tool_call_update":
        this.tool(update);
        return;
      case "plan": {
        const entries = Array.isArray(update.entries) ? (update.entries as Json[]) : [];
        if (!entries.length) return;
        const lines = entries.map((e) => `${e.status === "completed" ? "✓" : e.status === "in_progress" ? "→" : "·"} ${String(e.content ?? "")}`);
        this.emit({ type: "tool.start", toolId: "acp-plan", name: "plan", title: "Plan", category: "plan" });
        this.emit({ type: "tool.end", toolId: "acp-plan", output: lines.join("\n") });
        return;
      }
      case "usage_update": {
        const window = JSON.stringify([update.used, update.size]);
        // Vibe repeats it after every piece of text.
        if (typeof update.used === "number" && window !== this.window) {
          this.window = window;
          this.emit({ type: "window", usedTokens: update.used, ...(typeof update.size === "number" ? { windowTokens: update.size } : {}) });
        }
        const meta = ((update._meta as Json | undefined)?.antigravity as Json | undefined)?.turnUsage as Json | undefined;
        if (meta) this.addUsage(meta);
        return;
      }
      default:
        return;
    }
  }

  /** Final usage returned by `session/prompt` (`{ usage: { inputTokens, outputTokens, … } }`). */
  addUsage(u: Json) {
    this.usage = { ...this.usage, ...readTokens(u) };
  }

  /** Tools still open at the end of the turn are closed (interruption, silent agent). */
  closeOpenTools(reason: string) {
    for (const [toolId, t] of this.tools) {
      if (!t.done) {
        t.done = true;
        this.emit({ type: "tool.end", toolId, output: reason, isError: true });
      }
    }
  }

  titleOf(toolId: string): string | undefined {
    return this.tools.get(toolId)?.title;
  }

  /** A call with all that is known of it: a permission request may give no more than its id. */
  callOf(update: Json): Json {
    const said = Object.entries(update).filter(([, value]) => value !== undefined && value !== null);
    return { ...this.tools.get(String(update.toolCallId ?? ""))?.call, ...Object.fromEntries(said) };
  }

  private tool(u: Json) {
    const toolId = String(u.toolCallId ?? "");
    // Vibe also sends its todos as a plan.
    if (!toolId || this.compaction(toolId, u) || metaOf(u).effect_kind === "todo") return;
    const known = this.tools.get(toolId);
    const call = this.callOf(u);
    const diff = diffOf(u, this.cwd);
    const retitled = typeof u.title === "string" && u.title.trim() !== "";
    const { name, title, category } = known && !retitled ? known : describeCall(call, this.cwd);
    if (!known || retitled || diff) {
      // Tool announcement (or refinement): title, category, input, diff.
      this.emit({ type: "tool.start", toolId, name, title, category, input: call.rawInput, ...(diff ? { diff } : {}) });
    }
    const state: ToolState = { name, title, category, call, done: known?.done ?? false };
    this.tools.set(toolId, state);

    const status = u.status;
    if ((status === "completed" || status === "failed") && !state.done) {
      state.done = true;
      const output = outputOf(u);
      this.emit({ type: "tool.end", toolId, output: output ? truncate(output) : undefined, isError: status === "failed", ...(diff ? { diff } : {}) });
    }
  }

  /** Vibe announces a compaction as a tool call, and twice when it was asked for with /compact. */
  private compaction(toolId: string, u: Json): boolean {
    if (metaOf(u).checkpoint_kind === "compaction" || u.title === "Compacting conversation history...") this.compactions.add(toolId);
    if (!this.compactions.has(toolId)) return false;
    const running = u.status !== "completed" && u.status !== "failed";
    if (running !== this.compacting) {
      this.compacting = running;
      this.emit({ type: "compaction", status: running ? "running" : u.status === "failed" ? "failed" : "done" });
    }
    return true;
  }
}

const metaOf = (u: Json) => (u._meta ?? {}) as Json;
const blocksOf = (u: Json) => (Array.isArray(u.content) ? (u.content as Json[]) : []);

function describeCall(call: Json, cwd: string): CallTitle {
  const kind = typeof call.kind === "string" ? call.kind : "other";
  const raw = typeof call.title === "string" && call.title.trim() ? call.title.trim() : kind;
  // MCP tools: agy announces them as "MCP Tool <name>" (kind execute).
  const mcp = /^MCP Tool\s+(.+)$/i.exec(raw)?.[1];
  if (mcp) return { name: mcp, title: `MCP · ${mcp}`, category: "mcp" };
  const named = describeVibeCall(call);
  if (named) return { name: kind, ...named };

  const verb = KIND_VERB[kind];
  const command = kind === "execute" ? (call.rawInput as Json | undefined)?.command : undefined;
  const location = Array.isArray(call.locations) ? (call.locations as Json[])[0]?.path : undefined;
  // agy titles it "File hello.txt"; we prefer "Edit · hello.txt".
  const target = typeof command === "string" ? short(command) : typeof location === "string" ? shortPath(pathFrom(cwd, location)) : raw;
  return { name: kind, title: verb ? `${verb} · ${target}` : raw, category: KIND_CATEGORY[kind] ?? "other" };
}

/** Vibe says in `_meta` which tool it calls. Null for those its title and its kind are enough for. */
function describeVibeCall(call: Json): (Omit<CallTitle, "name"> & { name?: string }) | null {
  const meta = metaOf(call);
  const text = (key: string) => short(typeof meta[key] === "string" ? meta[key] : undefined);
  const [, server, tool] = /^mcp_([\w-]+)\.(.+)$/.exec(String(meta.tool_name)) ?? [];
  if (tool) return { name: `mcp__${server}__${tool}`, title: `MCP · ${server} · ${tool}`, category: "mcp" };
  switch (meta.effect_kind) {
    case "file_search":
      return { title: `Search · ${text("query")}`, category: "search" };
    case "web_search":
      return { title: `Web search · ${text("query")}`, category: "web" };
    case "skill":
      return { title: `Skill · ${text("skill_name")}`, category: "other" };
    case "subagent":
      return { title: `Subagent · ${text("task")}`, category: "agent" };
    default:
      return null;
  }
}

function blockText(content: unknown): string {
  const c = content as Json | undefined;
  return c && c.type === "text" && typeof c.text === "string" ? c.text : "";
}

function diffOf(u: Json, cwd: string): string | undefined {
  const files = new Map<string, string>();
  for (const { type, path, oldText, newText } of blocksOf(u)) {
    if (type !== "diff" || typeof path !== "string" || typeof newText !== "string") continue;
    const name = pathFrom(cwd, path);
    const diff = typeof oldText === "string" ? editDiff(name, oldText, newText, resolve(cwd, path)) : unifiedDiff(name, "", newText);
    const known = files.get(name);
    // Several edits of one file: its name once, then what each changes.
    files.set(name, known ? known + diff.replace(/^---.*\n\+\+\+.*\n/, "") : diff);
  }
  return files.size ? [...files.values()].join("\n") : undefined;
}

/** What a finished call gave back. Vibe keeps the two streams of a command apart, and ends an MCP answer with the name of the tool. */
function outputOf(u: Json): string {
  const { stdout, stderr, output, error } = (u.rawOutput ?? {}) as { stdout?: unknown; stderr?: unknown; output?: unknown; error?: { message?: unknown } };
  if (u.status === "failed" && typeof error?.message === "string") return error.message;
  const lines = blocksOf(u).map((block) => (block.type === "content" ? blockText(block.content) : ""));
  const text = lines.filter((line) => line && line !== metaOf(u).tool_name).join("\n");
  if (text) return text;
  if (typeof stdout !== "string" || typeof stderr !== "string") return stringify(u.rawOutput);
  return typeof output === "string" && output ? output : [stdout, stderr].filter(Boolean).join(stdout.endsWith("\n") ? "" : "\n");
}

function stringify(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/* ------------------------------------------------------------------ */
/* Choosing the mode, the model, the MCP servers                       */
/* ------------------------------------------------------------------ */

/** Candidate ACP mode ids for each Yume mode, in order of preference (agy, Gemini, Cursor). */
export const MODE_CANDIDATES: Record<ExecutionMode, string[]> = {
  "approval-required": ["default", "ask", "normal"],
  "auto-accept-edits": ["accept-edits", "acceptEdits", "auto_edit", "autoEdit", "auto-edit", "default"],
  "full-access": ["yolo", "bypassPermissions", "auto-approve", "auto", "agent", "default"],
};

export function pickMode(mode: ExecutionMode, available: { id: string }[]): string | null {
  for (const id of MODE_CANDIDATES[mode]) if (available.some((m) => m.id === id)) return id;
  return null;
}

const isEdit = (call: Json) => ["edit", "delete", "move"].includes(String(call.kind));

/** Files a call says it touches. */
function pathsOf(call: Json): string[] {
  const named = [call.locations, call.content].flatMap((list) => (Array.isArray(list) ? (list as Json[]) : []));
  return named.flatMap(({ path }) => (typeof path === "string" ? path : []));
}

/**
 * Answer to `session/request_permission` without asking the user, based on the Yume mode:
 * full access → everything is allowed; accept edits → edits go through, unless they leave the working folder.
 * `null`: the user must be asked (approval card).
 */
export function autoPermission(mode: ExecutionMode, call: Json, cwd: string): "allow" | null {
  if (mode === "full-access") return "allow";
  if (mode !== "auto-accept-edits" || !isEdit(call)) return null;
  const paths = pathsOf(call);
  return !paths.length || editsStayIn(cwd, paths) ? "allow" : null;
}

/** The same for a Baku: Yume's tools ask the user themselves when it matters, and its folder is its own. */
export function bakuPermission(call: Json, cwd: string): "allow" | null {
  if (yumeTool(call)) return "allow";
  const paths = pathsOf(call);
  return isEdit(call) && editsStayIn(cwd, paths) && !paths.some((path) => isAgentFile(cwd, path)) ? "allow" : null;
}

/**
 * Which of Yume's own tools the agent asks about, null for anything else. Only what the agent itself writes
 * counts: a "MCP Tool <server> <tool>" title, the "mcp_yume.<tool>" Vibe puts in `_meta`, or a call id made of
 * the tool's name and a number ("mcp_yume_click-1766400000000", "mcp_yume_click_1766400000000_2"). When the two
 * disagree, or when the call comes with a command or a file, the user is asked.
 */
export function yumeTool(call: Json): string | null {
  const title = typeof call.title === "string" ? call.title : "";
  const id = typeof call.toolCallId === "string" ? call.toolCallId : "";
  const titled = /^MCP Tool\s+(?:mcp_+)?yume[\s_.:/]+(\w+)$/i.exec(title)?.[1] ?? /^mcp_yume\.(\w+)$/.exec(String(metaOf(call).tool_name))?.[1];
  const numbered = /^(?:mcp_+)?yume_+([a-z_]+?)(?:-\d+(?:-[\da-f]+)?|_\d+_\d+)?$/i.exec(id)?.[1];
  const other = (!titled && /^MCP Tool\s/i.test(title)) || (!numbered && /^mcp_/i.test(id));
  if (other || (titled && numbered && titled !== numbered)) return null;
  return actsOutside(call) ? null : (titled ?? numbered ?? null);
}

/**
 * What "Allow for this thread" covers: a kind of action, or one MCP tool. Some agents announce their MCP
 * tools as commands: allowing one must not allow the other. What cannot be told apart is asked each time.
 */
export function permissionKey(call: Json, title: string): string {
  const mcp = /^MCP · (.+)$/.exec(title)?.[1];
  if (mcp) return actsOutside(call) ? `acp:${call.toolCallId}` : `mcp:${mcp}`;
  const kind = typeof call.kind === "string" ? call.kind : "other";
  return kind === "other" ? `acp:other:${title}` : `acp:${kind}`;
}

/** Yume's tools take neither: such a call is something else under one of their names. */
function actsOutside({ rawInput, locations, content }: Json): boolean {
  const input = typeof rawInput === "object" && rawInput !== null ? rawInput : {};
  const blocks = Array.isArray(content) ? (content as Json[]) : [];
  const files = Array.isArray(locations) ? locations : [];
  return "command" in input || "CommandLine" in input || files.length > 0 || blocks.some((block) => block?.type === "diff");
}

/** Picks the option matching the decision; always returns the `optionId` given by the agent. */
export function permissionOutcome(decision: "allow" | "deny" | "cancel", options: { optionId: string; kind?: string }[]) {
  if (decision === "cancel") return { outcome: { outcome: "cancelled" } };
  const wanted = decision === "allow" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const option = wanted.map((k) => options.find((o) => o.kind === k)).find(Boolean);
  return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
}

const pairs = (record: Record<string, string> | undefined) => Object.entries(record ?? {}).map(([name, value]) => ({ name, value }));

/** MCP servers in ACP format: stdio (env as array) and http (headers as array) if the agent can reach them. */
export function acpMcpServers(servers: McpServerConfig[], yume: TurnContext["yumeMcp"], http: boolean): Json[] {
  const list: Json[] = [];
  for (const s of servers) {
    const name = s.name.replace(/[^\w-]/g, "_");
    if (s.transport.type === "stdio") {
      list.push({ name, command: s.transport.command, args: s.transport.args ?? [], env: pairs(s.transport.env) });
    } else if (http) {
      list.push({ type: "http", name, url: s.transport.url, headers: pairs(s.transport.headers) });
    }
  }
  if (yume && http) list.push({ type: "http", name: "yume", url: yume.url, headers: pairs(yume.headers) });
  return list;
}

function promptBlocks(ctx: TurnContext, imageSupport: boolean): Json[] {
  const inline = (a: StoredAttachment) => imageSupport && a.isImage && statSync(a.path).size <= MAX_INLINE_IMAGE;
  const blocks: Json[] = [{ type: "text", text: promptWithAttachments(ctx.prompt, ctx.attachments, inline) }];
  for (const a of ctx.attachments) {
    if (inline(a)) blocks.push({ type: "image", mimeType: a.mime, data: readFileSync(a.path).toString("base64") });
  }
  return blocks;
}

/* ------------------------------------------------------------------ */
/* Full turn                                                            */
/* ------------------------------------------------------------------ */

export interface AcpTurnOptions {
  launch: AcpLaunch;
  /** Accepts http MCP servers even if the agent does not advertise it. */
  acceptsHttpMcp?: boolean;
  /** Prefer `session/resume` (no history replay) over `session/load`. */
  preferResume?: boolean;
  /** Help message if the agent requires signing in. */
  loginHint: string;
  clientVersion: string;
  clientMeta?: Json;
  /** Optional agent-specific readiness check before opening a session. */
  checkReady?: (conn: AcpConnection) => Promise<void>;
  /** Require the agent to acknowledge the requested execution mode before prompting. */
  requireMode?: boolean;
  /** Time to let the agent flush its session after closing stdin. */
  shutdownGraceMs?: number;
}

function openAcp(launch: AcpLaunch, cwd?: string, onStderr?: (data: string) => void) {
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

function initialize(conn: AcpConnection, version: string, meta?: Json) {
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

/**
 * Plays an ACP turn: opens or resumes the session, sets mode and model, relays output and approvals.
 */
export async function runAcpTurn(ctx: TurnContext, opts: AcpTurnOptions): Promise<void> {
  if (ctx.signal.aborted) return;
  const agent = openAcp(opts.launch, ctx.cwd, (data) => ctx.emit({ type: "raw", data }));
  const { conn } = agent;

  const mapper = new AcpUpdateMapper(ctx.cwd, ctx.emit);
  let sessionId: string | null = null;
  let replaying = false;
  const pendingPermissions = new Set<() => void>();

  conn.onNotification = (method, params) => {
    if (method !== "session/update" || replaying) return;
    if (sessionId && params.sessionId && params.sessionId !== sessionId) return;
    mapper.apply((params.update ?? {}) as Json);
  };

  conn.onRequest = async (method, params) => {
    if (method !== "session/request_permission") throw new RpcFailure(-32601, `Unsupported method: ${method}`);
    const asked = (params.toolCall ?? {}) as Json;
    const options = (Array.isArray(params.options) ? params.options : []) as { optionId: string; kind?: string }[];
    if (ctx.signal.aborted) return permissionOutcome("cancel", options);
    // The tool in question shows up in the feed before the approval card.
    mapper.apply({ ...asked, sessionUpdate: "tool_call_update" });
    const toolCall = mapper.callOf(asked);
    const free = FREE_TOOLS.includes(yumeTool(toolCall) ?? "");
    const auto = ctx.confined ? bakuPermission(toolCall, ctx.cwd) : free ? "allow" : autoPermission(ctx.mode, toolCall, ctx.cwd);
    if (auto) return permissionOutcome(auto, options);
    const title = mapper.titleOf(String(toolCall.toolCallId ?? "")) ?? "Agent action";
    let cancel!: () => void;
    const cancelled = new Promise<"cancel">((r) => (cancel = () => r("cancel")));
    pendingPermissions.add(cancel);
    try {
      const decision = await Promise.race([ctx.requestApproval({ toolName: permissionKey(toolCall, title), toolId: String(toolCall.toolCallId ?? "") || undefined, title, input: toolCall.rawInput }), cancelled]);
      return permissionOutcome(ctx.signal.aborted ? "cancel" : decision, options);
    } finally {
      pendingPermissions.delete(cancel);
    }
  };

  let promptDone = false;
  const onAbort = () => {
    if (sessionId) conn.notify("session/cancel", { sessionId });
    for (const cancel of pendingPermissions) cancel();
    // The agent should hand back control (stopReason "cancelled"); otherwise we stop the process.
    setTimeout(() => {
      if (!promptDone) agent.stop();
    }, CANCEL_TIMEOUT_MS).unref();
  };
  ctx.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const init = await initialize(conn, opts.clientVersion, opts.clientMeta);
    await opts.checkReady?.(conn);
    if (ctx.signal.aborted) return;
    const caps = (init.agentCapabilities ?? {}) as Json;
    const httpMcp = Boolean((caps.mcpCapabilities as Json | undefined)?.http) || Boolean(opts.acceptsHttpMcp);
    const imageSupport = Boolean((caps.promptCapabilities as Json | undefined)?.image);
    const sessionCaps = (caps.sessionCapabilities ?? {}) as Json;
    const mcpServers = acpMcpServers(ctx.mcpServers, ctx.yumeMcp, httpMcp);

    // Session: resume if possible, otherwise a new one.
    let session: Json | null = null;
    if (ctx.sessionId) {
      const canResume = Boolean(sessionCaps.resume);
      const canLoad = Boolean(caps.loadSession);
      const method = canResume && (opts.preferResume || !canLoad) ? "session/resume" : canLoad ? "session/load" : null;
      if (method) {
        replaying = method === "session/load";
        try {
          session = (await conn.request<Json>(method, { sessionId: ctx.sessionId, cwd: ctx.cwd, mcpServers })) ?? {};
          sessionId = ctx.sessionId;
        } catch (err) {
          if (isAuthError(err)) throw new Error(opts.loginHint);
          ctx.emit({ type: "raw", data: `[yume] could not resume the session (${(err as Error).message}), starting a new session\n` });
        } finally {
          replaying = false;
        }
      }
    }
    if (!sessionId) {
      try {
        session = await conn.request<Json>("session/new", { cwd: ctx.cwd, mcpServers });
      } catch (err) {
        throw isAuthError(err) ? new Error(opts.loginHint) : err;
      }
      sessionId = String(session.sessionId ?? "");
      if (!sessionId) throw new Error("The agent did not open an ACP session.");
    }
    let options = configOptionsOf(session);
    const model = ctx.model ?? currentAcpModel(session ?? {}, options);
    ctx.emit({ type: "session", sessionId, ...(model ? { model } : {}) });
    const offered = acpModels(session);
    if (offered.length) ctx.emit({ type: "models", models: offered });

    // Execution mode.
    const modes = (session?.modes ?? {}) as { currentModeId?: string; availableModes?: { id: string }[] };
    // A Baku's agent asks about every edit: Yume looks at where it goes.
    const wantedMode = pickMode(ctx.confined ? "approval-required" : ctx.mode, modes.availableModes ?? []);
    if (!wantedMode && opts.requireMode) throw new Error("The agent did not offer the requested execution mode.");
    if (wantedMode && wantedMode !== modes.currentModeId) {
      await conn.request("session/set_mode", { sessionId, modeId: wantedMode }).catch((err: Error) => {
        if (opts.requireMode) throw err;
        ctx.emit({ type: "raw", data: `[yume] mode ${wantedMode} rejected: ${err.message}\n` });
      });
    }

    // Model: "models" list (combined ids) or "model" config option.
    if (ctx.model) {
      const switched = await setModel(conn, sessionId, ctx.model, session ?? {}, ctx);
      if (switched) options = switched.options;
    }

    // Reasoning effort: the "thought_level" config option, when the agent offers one for this model.
    // Unknown when the agent sent no config options (some do not on resume).
    const thought = options ? thoughtOption(options) : undefined;
    if (thought !== undefined) ctx.emit({ type: "efforts", model: ctx.model ?? "", efforts: thought?.values ?? [] });
    if (ctx.effort) await setEffort(conn, sessionId, ctx.effort, thought, ctx);

    if (ctx.signal.aborted) return;
    // Resume failed or nothing to resume: the new session gets the earlier conversation.
    const prompt = withContext(ctx, sessionId !== ctx.sessionId, false);
    const result = await conn.request<Json>("session/prompt", { sessionId, prompt: promptBlocks({ ...ctx, prompt }, imageSupport) });
    promptDone = true;
    if (result?.usage) mapper.addUsage(result.usage as Json);
    if (Object.keys(mapper.usage).length) ctx.emit({ type: "usage", usage: mapper.usage });
    const stop = result?.stopReason;
    if (stop === "refusal") ctx.emit({ type: "text", text: "_The agent refused to continue._" });
    else if (stop === "max_tokens" || stop === "max_turn_requests") ctx.emit({ type: "text", text: "_Turn stopped: agent limit reached._" });
  } catch (err) {
    if (ctx.signal.aborted) return;
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    promptDone = true;
    ctx.signal.removeEventListener("abort", onAbort);
    for (const cancel of pendingPermissions) cancel();
    mapper.closeOpenTools(ctx.signal.aborted ? "Interrupted" : "Finished without result");
    await agent.close(opts.shutdownGraceMs);
  }
}

function configOptionsOf(holder: unknown): Json[] | null {
  const options = (holder as { configOptions?: unknown } | null)?.configOptions;
  return Array.isArray(options) ? (options as Json[]) : null;
}

function currentAcpModel(session: Json, options: Json[] | null): string | undefined {
  const id = acpModelOption(options)?.currentValue ?? (session.models as Json | undefined)?.currentModelId;
  return typeof id === "string" && id ? id : undefined;
}

/** The session's "thought_level" select option (ACP config option category), with its values. */
export function thoughtOption(options: Json[] | null): { id: string; current: string | null; values: string[] } | null {
  const option = options?.find((o) => o.category === "thought_level" || o.id === "thought_level");
  if (!option || !Array.isArray(option.options)) return null;
  const values = (option.options as Json[]).map((o) => o.value).filter((v): v is string => typeof v === "string" && v.length > 0);
  return values.length ? { id: String(option.id), current: typeof option.currentValue === "string" ? option.currentValue : null, values } : null;
}

/**
 * Selects the model. When it switched, returns the config options as they stand afterwards
 * (null: unknown, the agent did not send them); null when nothing changed.
 */
async function setModel(conn: AcpConnection, sessionId: string, model: string, session: Json, ctx: TurnContext): Promise<{ options: Json[] | null } | null> {
  const models = (session.models ?? {}) as { currentModelId?: string; availableModels?: { modelId: string }[] };
  const configOptions = configOptionsOf(session) ?? [];
  const option = acpModelOption(configOptions);
  const optionValues = Array.isArray(option?.options) ? (option.options as Json[]).map((o) => String(o.value)) : [];
  try {
    if (models.availableModels?.some((m) => m.modelId === model)) {
      if (models.currentModelId !== model) {
        await conn.request("session/set_model", { sessionId, modelId: model });
        return { options: null };
      }
    } else if (option && optionValues.includes(model)) {
      // The thinking levels on offer depend on the model: the answer lists them again.
      if (option.currentValue !== model) return { options: configOptionsOf(await conn.request<Json>("session/set_config_option", { sessionId, configId: option.id, value: model })) };
    } else {
      ctx.emit({ type: "raw", data: `[yume] model ${model} unknown to the agent, keeping the default model\n` });
    }
  } catch (err) {
    ctx.emit({ type: "raw", data: `[yume] model change rejected: ${(err as Error).message}\n` });
  }
  return null;
}

/** `thought` undefined: the session did not list its options, the agent checks the level itself. */
async function setEffort(conn: AcpConnection, sessionId: string, effort: string, thought: ReturnType<typeof thoughtOption> | undefined, ctx: TurnContext) {
  if (thought === null || (thought && !thought.values.includes(effort))) {
    ctx.emit({ type: "raw", data: `[yume] effort ${effort} not offered for this model, keeping the agent's setting\n` });
    return;
  }
  if (thought?.current === effort) return;
  await conn.request("session/set_config_option", { sessionId, configId: thought?.id ?? "thought_level", value: effort }).catch((err: Error) => {
    ctx.emit({ type: "raw", data: `[yume] effort ${effort} rejected: ${err.message}\n` });
  });
}

function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  killTree(child.pid, "SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
  }, KILL_GRACE_MS).unref();
}

function isAuthError(err: unknown) {
  return err instanceof RpcFailure && (err.code === -32000 || /auth|login|sign in|credential/i.test(err.message));
}

function exitMessage(code: number | null, signal: NodeJS.Signals | null, stderr: string) {
  const tail = stderr.trim().split("\n").slice(-3).join(" ").slice(-400);
  return `The agent stopped (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ""}`;
}
