import { commandImages, imageResult } from "./images.ts";
import type { ExecutionMode, ProviderQuota, QuotaWindow, QuotaWindowKind, ToolCategory, TurnUsage } from "@yume/protocol";
import { FREE_TOOLS } from "../mcp/free-tools.ts";
import { AcpConnection, type AcpLaunch } from "./acp-agent.ts";
import { contentToText, truncate } from "./cli-provider.ts";
import { editsStayIn, isAgentFile } from "./edits.ts";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter, onEnd, spawnCommand } from "./process.ts";
import { addTokens, readTokens } from "./tokens.ts";
import { pathFrom } from "./tools.ts";
import { promptWithAttachments, withContext, type ProviderEvent, type TurnContext, type YumeMcpAccess } from "./types.ts";

/*
 * Codex via `codex app-server`: JSON-RPC 2.0 over stdio, like ACP but with Codex's vocabulary
 * (thread/start|resume, turn/start, turn/interrupt, item/*, per-item approval requests).
 *
 * Compared with `codex exec --json`, we gain:
 *   - interactive approvals (command, file changes, MCP call);
 *   - modes that really ask (`untrusted` policy), instead of plain read-only or a silent sandbox;
 *   - clean interruption (`turn/interrupt`) and streamed text.
 * One process per turn; the Codex thread is resumed on the next turn (`thread/resume`).
 */

type Json = Record<string, any>;

/** Time given to Codex to close the turn after `turn/interrupt`. */
const INTERRUPT_TIMEOUT_MS = 5000;

/**
 * Approval policy and sandbox per execution mode. With `on-request` the model decides when to ask,
 * so Auto-edit takes `untrusted` too and Yume accepts the edits itself (see `editsStayIn`).
 * An allowed command still runs in the sandbox: with `read-only`, Ask would let the user allow writes that then fail.
 */
export const CODEX_POLICY: Record<ExecutionMode, { approvalPolicy: string; sandbox: string }> = {
  "approval-required": { approvalPolicy: "untrusted", sandbox: "workspace-write" },
  "auto-accept-edits": { approvalPolicy: "untrusted", sandbox: "workspace-write" },
  "full-access": { approvalPolicy: "never", sandbox: "danger-full-access" },
};

/** Above the longest wait of Yume's tools (an hour); Codex gives up on a call after a minute by default. */
const YUME_TOOL_TIMEOUT_S = 3700;

const FREE = Object.fromEntries(FREE_TOOLS.map((name) => [name, { approval_mode: "approve" }]));

/** Yume's own server. A Baku's tools ask the user themselves when it matters: no second question from Codex. */
export function codexYumeServer(yume: YumeMcpAccess, confined = false): Json {
  return { url: yume.url, http_headers: yume.headers, tool_timeout_sec: YUME_TOOL_TIMEOUT_S, ...(confined ? { default_tools_approval_mode: "approve" } : { tools: FREE }) };
}

/**
 * What a Baku's agent goes without: a terminal, the desktop, and the accounts connected to ChatGPT
 * (`apps`: mail, files). A page could talk it into using them.
 */
const CODEX_CONFINED = Object.fromEntries(["shell_tool", "apps", "plugins", "browser_use", "computer_use"].map((f) => [`features.${f}`, false]));

/** Turns off the MCP servers of the user's own Codex settings: mail, files or the desktop are not for a Baku. */
async function ownServersOff(conn: AcpConnection, cwd: string): Promise<Record<string, Json>> {
  const { config } = await conn.request<Json>("config/read", { cwd });
  const names = Object.keys(config?.mcp_servers ?? {}).filter((name) => name !== "yume");
  return Object.fromEntries(names.map((name) => [`mcp_servers.${name}`, { enabled: false }]));
}

/** MCP servers (Yume included) in the Codex thread configuration: `mcp_servers.<name>`. */
export function codexMcpConfig(ctx: Pick<TurnContext, "mcpServers" | "yumeMcp" | "confined">): Record<string, Json> {
  const config: Record<string, Json> = {};
  const clean = (v: Json) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  for (const s of ctx.mcpServers) {
    config[`mcp_servers.${s.name}`] =
      s.transport.type === "stdio"
        ? clean({ command: s.transport.command, args: s.transport.args ?? [], env: s.transport.env, cwd: s.transport.cwd })
        : clean({ url: s.transport.url, http_headers: s.transport.headers });
  }
  if (ctx.yumeMcp) config["mcp_servers.yume"] = codexYumeServer(ctx.yumeMcp, ctx.confined);
  return config;
}

const short = (s: string, n = 72) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

const POSIX_SHELL = /^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/;
const POWERSHELL = /^(?:"[^"]*[\\/]|\S*[\\/])?(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-(?!c)\w+\s+)*-c(?:ommand)?\s+([\s\S]+)$/i;

/** Strips the shell wrapper Codex adds around commands: `/bin/bash -lc '…'`, or `powershell.exe -Command "…"` on Windows. */
export function plainCommand(command: string) {
  const posix = POSIX_SHELL.exec(command.trim());
  if (posix) return posix[2]!;
  const script = POWERSHELL.exec(command.trim())?.[1];
  if (!script) return command;
  if (/^'[\s\S]*'$/.test(script)) return script.slice(1, -1);
  return /^"[\s\S]*"$/.test(script) ? script.slice(1, -1).replace(/\\(["\\])/g, "$1") : script;
}

/** Field by field difference of two token reports (thread totals). */
function minus(a: Json, b: Json): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(a)) if (typeof v === "number") out[k] = Math.max(0, v - (typeof b[k] === "number" ? (b[k] as number) : 0));
  return out;
}

/** Turns Codex `item/*` notifications into Yume events. No network state: testable on its own. */
export class CodexItemMapper {
  private readonly tools = new Map<string, { title: string; done: boolean }>();
  /** Files each patch writes, the new name of a moved file included. */
  private readonly patches = new Map<string, string[]>();
  private readonly streamed = new Set<string>();
  private wroteText = false;
  /** Thread totals before this turn's first request, and the latest totals. */
  private baseline: Json | undefined;
  private latest: Json | undefined;
  /** Sum of per request reports, when the totals are missing. */
  private summed: TurnUsage = {};
  /** Turn being counted, once turn/start answered (undefined before; null when Codex gave no id). */
  private turnId: string | null | undefined;
  /** Token reports for some turn that came before turn/start answered: counted once it is known. */
  private early: Json[] = [];
  /** Context size reported since the compaction in progress started. */
  private compacted: number | undefined;

  constructor(
    private readonly cwd: string,
    private readonly emit: (e: ProviderEvent) => void,
  ) {}

  /** Tokens billed for this turn: every request counts, not only the last one. */
  get usage(): TurnUsage {
    if (this.baseline && this.latest) return readTokens(minus(this.latest, this.baseline));
    return this.summed;
  }

  /**
   * The turn whose tokens count. A report of another turn (a late one from the previous turn)
   * is dropped, so a turn never pays for the one before it.
   */
  setTurn(turnId: string | null) {
    this.turnId = turnId;
    const early = this.early;
    this.early = [];
    for (const p of early) this.tokens(p);
  }

  titleOf(itemId: string) {
    return this.tools.get(itemId)?.title;
  }

  filesOf(itemId: string) {
    return this.patches.get(itemId) ?? [];
  }

  notification(method: string, p: Json) {
    switch (method) {
      case "item/started":
        return this.item(p.item ?? {}, false);
      case "item/completed":
        return this.item(p.item ?? {}, true);
      case "item/agentMessage/delta":
        if (typeof p.delta === "string" && p.delta) {
          if (!this.streamed.has(p.itemId)) this.startMessage(String(p.itemId));
          this.emit({ type: "text.delta", text: p.delta });
        }
        return;
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
        if (typeof p.delta === "string") this.emit({ type: "reasoning.delta", text: p.delta });
        return;
      case "turn/plan/updated": {
        const steps = Array.isArray(p.plan) ? (p.plan as { step: string; status: string }[]) : [];
        const mark = (s: string) => (s === "completed" ? "✓" : s === "inProgress" ? "›" : "·");
        const lines = steps.map((s) => `${mark(s.status)} ${s.step}`);
        if (p.explanation) lines.unshift(String(p.explanation), "");
        this.emit({ type: "tool.start", toolId: "codex-plan", name: "plan", title: "Plan", category: "plan" });
        this.emit({ type: "tool.end", toolId: "codex-plan", output: lines.join("\n") });
        return;
      }
      case "thread/tokenUsage/updated": {
        const used = p.tokenUsage?.last?.totalTokens;
        const size = p.tokenUsage?.modelContextWindow;
        if (typeof used === "number") {
          this.compacted = used;
          this.emit({ type: "window", usedTokens: used, ...(typeof size === "number" ? { windowTokens: size } : {}) });
        }
        return this.tokens(p);
      }
    }
  }

  private tokens(p: Json) {
    const turn = typeof p.turnId === "string" && p.turnId ? p.turnId : null;
    if (turn && this.turnId === undefined) {
      this.early.push(p);
      return;
    }
    if (turn && this.turnId && turn !== this.turnId) return;
    const last = (p.tokenUsage?.last ?? {}) as Json;
    const total = p.tokenUsage?.total as Json | undefined;
    if (total && typeof total.inputTokens === "number") {
      this.baseline ??= minus(total, last);
      this.latest = total;
    } else {
      this.summed = addTokens(this.summed, readTokens(last));
    }
  }

  private startMessage(itemId: string) {
    this.streamed.add(itemId);
    if (this.wroteText) this.emit({ type: "text.delta", text: "\n\n" });
    this.wroteText = true;
  }

  private item(item: Json, completed: boolean) {
    const id = String(item.id ?? "");
    switch (item.type) {
      case "agentMessage":
        // Full text if no fragment was streamed for this message.
        if (completed && !this.streamed.has(id) && typeof item.text === "string" && item.text) {
          this.startMessage(id);
          this.emit({ type: "text.delta", text: item.text });
        }
        return;
      case "reasoning":
        return;
      case "commandExecution": {
        const command = plainCommand(String(item.command ?? ""));
        const actions = Array.isArray(item.commandActions) ? (item.commandActions as Json[]) : [];
        const kinds = new Set(actions.map((a) => a.type));
        const category: ToolCategory = kinds.size === 1 && kinds.has("read") ? "read" : kinds.size && [...kinds].every((k) => k === "search" || k === "listFiles") ? "search" : "command";
        this.tool(id, "shell", `Run · ${short(command)}`, category, { command, cwd: item.cwd });
        if (completed) {
          const unconfirmed = ["declined", "rejected", "skipped"].includes(item.status);
          const failed = item.status === "failed" || unconfirmed || (typeof item.exitCode === "number" && item.exitCode !== 0);
          const images = commandImages(item);
          const output = images.output ?? (item.status === "declined" ? "Declined" : undefined);
          this.end(id, { imageSources: images.imageSources, output: output === undefined || category === "command" ? output : truncate(output), isError: failed, unconfirmed });
        }
        return;
      }
      case "fileChange": {
        const changes = Array.isArray(item.changes) ? (item.changes as { path: string; kind?: { type?: string; move_path?: string | null }; diff?: string }[]) : [];
        this.patches.set(id, changes.flatMap((c) => (c.kind?.move_path ? [c.path, c.kind.move_path] : [c.path])));
        const paths = changes.map((c) => pathFrom(this.cwd, c.path));
        const diff = changes.map((c) => fileDiff(c.path, this.cwd, c.kind?.type, c.diff ?? "")).join("\n") || undefined;
        const verb = changes.length && changes.every((c) => c.kind?.type === "delete") ? "Delete" : "Edit";
        this.tool(id, "file_change", `${verb} · ${short(paths.join(", ")) || "files"}`, "edit", { changes: changes.map((c) => ({ path: c.path, kind: c.kind?.type })) }, diff);
        if (completed) this.end(id, { output: changes.map((c, i) => `${c.kind?.type ?? "update"} ${paths[i]}`).join("\n"), isError: item.status === "failed" || item.status === "declined", diff });
        return;
      }
      case "mcpToolCall": {
        this.tool(id, "mcp", `MCP · ${item.server ?? "?"} · ${item.tool ?? "?"}`, "mcp", item.arguments);
        if (completed) {
          const images = imageResult(item.result?.content);
          const text = truncate(images?.output ?? contentToText(item.result?.content));
          this.end(id, { imageSources: images?.imageSources, output: text || (item.error ? String(item.error.message ?? item.error) : undefined), isError: item.status === "failed" });
        }
        return;
      }
      case "dynamicToolCall":
        this.tool(id, String(item.tool ?? "tool"), `Tool · ${item.tool ?? "?"}`, "other", item.arguments);
        if (completed) this.end(id, { ...imageResult(item.contentItems), isError: item.success === false });
        return;
      case "webSearch": {
        const query = typeof item.query === "string" ? item.query : "";
        this.tool(id, "web_search", `Web search${query ? ` · ${short(query)}` : ""}`, "web", { query });
        if (completed) this.end(id, {});
        return;
      }
      case "imageView":
        this.tool(id, "image_view", `Image · ${pathFrom(this.cwd, String(item.path ?? ""))}`, "read", { path: item.path });
        if (completed) this.end(id, { imageSources: [String(item.path ?? "")] });
        return;
      case "contextCompaction":
        if (!completed) this.compacted = undefined;
        this.emit(completed ? { type: "compaction", status: "done", afterTokens: this.compacted } : { type: "compaction", status: "running" });
        return;
    }
  }

  private tool(id: string, name: string, title: string, category: ToolCategory, input: unknown, diff?: string) {
    const known = this.tools.get(id);
    if (known && known.title === title && !diff) return;
    this.tools.set(id, { title, done: known?.done ?? false });
    this.emit({ type: "tool.start", toolId: id, name, title, category, input, ...(diff ? { diff } : {}) });
  }

  private end(id: string, e: Omit<Extract<ProviderEvent, { type: "tool.end" }>, "type" | "toolId">) {
    const t = this.tools.get(id);
    if (!t || t.done) return;
    t.done = true;
    this.emit({ type: "tool.end", toolId: id, ...e });
  }

  /** Closes tools left open (interrupted or failed turn). */
  closeOpenTools(reason: string) {
    for (const [id, t] of this.tools) if (!t.done) this.end(id, { output: reason, isError: true, unconfirmed: true });
  }
}

/** Codex provides headerless hunks; we add `---`/`+++` for the diff panel. */
function fileDiff(path: string, cwd: string, kind: string | undefined, body: string) {
  const rel = pathFrom(cwd, path);
  if (body.startsWith("---") || body.startsWith("diff ")) return body;
  const from = kind === "add" ? "/dev/null" : `a/${rel}`;
  const to = kind === "delete" ? "/dev/null" : `b/${rel}`;
  if (!body.includes("@@") && body) {
    // Added or deleted file: Codex gives the raw content.
    const lines = body.replace(/\n$/, "").split("\n");
    const sign = kind === "delete" ? "-" : "+";
    const range = kind === "delete" ? `-1,${lines.length} +0,0` : `-0,0 +1,${lines.length}`;
    return `--- ${from}\n+++ ${to}\n@@ ${range} @@\n${lines.map((l) => sign + l).join("\n")}\n`;
  }
  return `--- ${from}\n+++ ${to}\n${body}${body.endsWith("\n") ? "" : "\n"}`;
}

export interface CodexAppServerOptions {
  launch: AcpLaunch;
  clientVersion: string;
  /** Sandbox override (`YUME_CODEX_SANDBOX`). */
  sandbox?: string;
}

/** Plays a Codex turn via `codex app-server`. */
export async function runCodexAppServerTurn(ctx: TurnContext, opts: CodexAppServerOptions): Promise<void> {
  const child = spawnCommand(opts.launch.command, opts.launch.args, {
    cwd: ctx.cwd,
    env: childEnv(opts.launch.env),
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });

  let stderrTail = "";
  const conn = new AcpConnection((line) => {
    if (child.stdin?.writable) child.stdin.write(line + "\n");
  });
  const lines = new LineSplitter((line) => conn.handleLine(line));
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => lines.push(d));
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (d: string) => {
    stderrTail = (stderrTail + d).slice(-4000);
    ctx.emit({ type: "raw", data: d });
  });

  let turnDone!: (turn: Json | Error) => void;
  const turnResult = new Promise<Json | Error>((r) => (turnDone = r));
  const exited = new Promise<void>((resolve) => {
    onEnd(child, (code, signal) => {
      lines.flush();
      const tail = stderrTail.trim().split("\n").slice(-3).join(" ").slice(-400);
      const err = new Error(`Codex stopped (${signal ?? `code ${code}`})${tail ? `: ${tail}` : ""}`);
      conn.close(err);
      turnDone(err);
      resolve();
    });
    child.on("error", (err) => {
      conn.close(err);
      turnDone(err);
      resolve();
    });
  });

  const mapper = new CodexItemMapper(ctx.cwd, ctx.emit);
  let threadId: string | null = null;
  let turnId: string | null = null;
  const pendingApprovals = new Set<() => void>();

  conn.onNotification = (method, raw) => {
    const params = raw as Json;
    if (threadId && params.threadId && params.threadId !== threadId) return;
    if (method === "turn/completed") {
      if (!turnId || params.turn?.id === turnId) turnDone((params.turn ?? {}) as Json);
      return;
    }
    if (method === "turn/started" && ctx.compact) {
      turnId = String(params.turn?.id ?? "") || null;
      return;
    }
    if (method === "account/rateLimits/updated") {
      const quota = codexQuota(params.rateLimits);
      if (quota) ctx.emit({ type: "quota", quota });
      return;
    }
    if (method === "error" && params.willRetry === false && params.error?.message) {
      ctx.emit({ type: "raw", data: `[codex] ${params.error.message}\n` });
      return;
    }
    mapper.notification(method, params);
  };

  const ask = async (toolName: string, title: string, input: unknown, toolId?: string) => {
    if (ctx.signal.aborted) return "cancel" as const;
    let cancel!: () => void;
    const cancelled = new Promise<"cancel">((r) => (cancel = () => r("cancel")));
    pendingApprovals.add(cancel);
    try {
      const d = await Promise.race([ctx.requestApproval({ toolName, toolId, title, input }), cancelled]);
      return ctx.signal.aborted ? ("cancel" as const) : d;
    } finally {
      pendingApprovals.delete(cancel);
    }
  };
  const decision = (d: "allow" | "deny" | "cancel") => ({ decision: d === "allow" ? "accept" : d === "deny" ? "decline" : "cancel" });

  conn.onRequest = async (method, raw) => {
    const p = raw as Json;
    switch (method) {
      case "item/commandExecution/requestApproval": {
        const command = plainCommand(String(p.command ?? ""));
        return decision(await ask("shell", `Run · ${short(command)}`, { command, cwd: p.cwd, reason: p.reason ?? undefined }, p.itemId));
      }
      case "item/fileChange/requestApproval": {
        const paths = mapper.filesOf(String(p.itemId));
        const plain = editsStayIn(ctx.cwd, paths) && !(ctx.confined && paths.some((path) => isAgentFile(ctx.cwd, path)));
        // A reason means more than a plain edit: Codex wants to write past its sandbox.
        if (ctx.mode === "auto-accept-edits" && !p.reason && !p.grantRoot && plain) return decision("allow");
        const title = mapper.titleOf(String(p.itemId)) ?? "File changes";
        return decision(await ask("file_change", p.reason ? `${title} (${p.reason})` : title, { reason: p.reason ?? undefined }, p.itemId));
      }
      case "mcpServer/elicitation/request": {
        // Simple confirmation (e.g. MCP tool call): a form with no required field.
        const schema = (p.requestedSchema ?? {}) as Json;
        const simple = p.mode !== "url" && !(Array.isArray(schema.required) && schema.required.length);
        if (!simple) return { action: "decline", content: null, _meta: null };
        const d = await ask(`mcp:${p.serverName}:${p.message}`, `MCP · ${p.serverName ?? "?"}: ${short(String(p.message ?? "confirmation"), 120)}`, { server: p.serverName, message: p.message });
        return { action: d === "allow" ? "accept" : d === "deny" ? "decline" : "cancel", content: d === "allow" ? {} : null, _meta: null };
      }
      case "item/permissions/requestApproval":
        // Widening sandbox permissions: denied (switch mode in Yume instead).
        ctx.emit({ type: "raw", data: `[yume] permission widening request denied${p.reason ? ` (${p.reason})` : ""}\n` });
        return { permissions: {}, scope: "turn" };
      case "item/tool/requestUserInput":
        return { answers: {} };
      default:
        throw new Error(`Unsupported method: ${method}`);
    }
  };

  const onAbort = () => {
    for (const cancel of pendingApprovals) cancel();
    // What Codex has not answered ends too: it may hang at any point.
    const end = () => {
      const err = new Error("interrupted");
      conn.close(err);
      turnDone(err);
    };
    // Nothing runs yet, so there is nothing to wait for.
    if (!threadId) return end();
    if (turnId) conn.request("turn/interrupt", { threadId, turnId }).catch(() => {});
    setTimeout(end, INTERRUPT_TIMEOUT_MS).unref();
  };
  ctx.signal.addEventListener("abort", onAbort, { once: true });

  const policy = CODEX_POLICY[ctx.mode];
  const sandbox = ctx.textOnly ? "read-only" : opts.sandbox ?? policy.sandbox;
  try {
    await conn.request("initialize", {
      clientInfo: { name: "yume", title: "Yume", version: opts.clientVersion },
      capabilities: { experimentalApi: false, requestAttestation: false },
    });
    conn.notify("initialized", {});

    // Developer instructions of this thread replace the user's own: theirs are read and kept in front.
    let developer: string | undefined;
    if (ctx.instructions) {
      try {
        const own: unknown = (await conn.request<Json>("config/read", { cwd: ctx.cwd })).config?.developer_instructions;
        developer = [typeof own === "string" ? own : "", ctx.instructions].filter(Boolean).join("\n\n");
      } catch {
        // Unknown: the note goes with the prompt, and theirs stay.
      }
    }

    const threadParams = {
      cwd: ctx.cwd,
      ...(ctx.textOnly ? { ephemeral: true } : {}),
      approvalPolicy: policy.approvalPolicy,
      sandbox,
      config: { ...codexMcpConfig(ctx), ...(ctx.confined ? { ...CODEX_CONFINED, ...(await ownServersOff(conn, ctx.cwd)) } : {}) },
      ...(ctx.model ? { model: ctx.model } : {}),
      ...(developer ? { developerInstructions: developer } : {}),
    };
    let thread: Json | null = null;
    if (ctx.sessionId) {
      try {
        thread = await conn.request<Json>("thread/resume", { threadId: ctx.sessionId, ...threadParams, excludeTurns: true });
      } catch (err) {
        if (ctx.compact) throw err;
        ctx.emit({ type: "raw", data: `[yume] could not resume the Codex thread (${(err as Error).message}), starting a new thread\n` });
      }
    }
    thread ??= await conn.request<Json>("thread/start", threadParams).catch((err: Error) => {
      throw /auth|login|sign in|api key/i.test(err.message) ? new Error("Codex is not signed in: run `codex login`.") : err;
    });
    threadId = String(thread.thread?.id ?? "");
    if (!threadId) throw new Error("Codex did not open a thread.");
    ctx.emit({ type: "session", sessionId: threadId, ...(thread.model ? { model: String(thread.model) } : {}), ...(threadId === ctx.sessionId ? { resumed: true } : {}) });

    if (ctx.signal.aborted) return;
    if (ctx.compact) {
      // Codex runs it as a turn of its own, announced by `turn/started`.
      mapper.setTurn(null);
      await conn.request("thread/compact/start", { threadId });
    } else {
      const isImage = (a: { isImage: boolean }) => a.isImage;
      // Resume failed or nothing to resume: the new Codex thread gets the earlier conversation.
      const prompt = withContext(ctx, threadId !== ctx.sessionId, false, Boolean(developer));
      const input = [
        { type: "text", text: promptWithAttachments(prompt, ctx.attachments, isImage), text_elements: [] },
        ...ctx.attachments.filter(isImage).map((a) => ({ type: "localImage", path: a.path })),
      ];
      // `effort`: one of the levels the model advertises (null leaves Codex's own setting).
      const started = await conn.request<Json>("turn/start", { threadId, input, ...(ctx.effort ? { effort: ctx.effort } : {}) });
      ctx.emit({ type: "submitted" });
      turnId = String(started.turn?.id ?? "") || null;
      mapper.setTurn(turnId);
    }
    if (ctx.signal.aborted && turnId) conn.request("turn/interrupt", { threadId, turnId }).catch(() => {});

    const turn = await turnResult;
    if (Object.keys(mapper.usage).length) ctx.emit({ type: "usage", usage: mapper.usage });
    if (ctx.signal.aborted) return;
    if (turn instanceof Error) throw turn;
    if (turn.status === "failed") throw new Error(String(turn.error?.message ?? "Codex: turn failed"));
  } catch (err) {
    if (ctx.signal.aborted) return;
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    ctx.signal.removeEventListener("abort", onAbort);
    mapper.closeOpenTools(ctx.signal.aborted ? "Interrupted" : "Finished without result");
    child.stdin?.end();
    if (child.exitCode === null && child.signalCode === null) {
      killTree(child.pid, "SIGTERM");
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) killTree(child.pid, "SIGKILL");
      }, KILL_GRACE_MS).unref();
    }
    await exited;
  }
}

/* ------------------------------------------------------------------ */
/* Subscription limits                                                 */
/* ------------------------------------------------------------------ */

function windowKind(minutes: unknown): QuotaWindowKind {
  if (minutes === 300) return "5h";
  if (minutes === 1440) return "day";
  if (minutes === 10_080) return "week";
  if (typeof minutes === "number" && minutes >= 40_000 && minutes <= 45_000) return "month";
  return "other";
}

/** `rateLimits` of `account/rateLimits/read` (or its update notification): primary and secondary windows. */
export function codexQuota(raw: unknown, now = Date.now()): ProviderQuota | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>;
  const windows: QuotaWindow[] = [];
  for (const w of [r.primary, r.secondary]) {
    if (!w || typeof w.usedPercent !== "number") continue;
    windows.push({
      kind: windowKind(w.windowDurationMins),
      usedFraction: Math.min(1, Math.max(0, w.usedPercent / 100)),
      resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
      ...(typeof w.windowDurationMins === "number" ? { durationMs: w.windowDurationMins * 60_000 } : {}),
    });
  }
  if (!windows.length) return null;
  return { groups: [{ name: null, windows }], plan: typeof r.planType === "string" ? r.planType : null, checkedAt: now };
}

/** Reads the ChatGPT subscription limits with a short-lived `codex app-server` (no model request). */
export async function readCodexQuota(launch: AcpLaunch, timeoutMs = 20_000): Promise<ProviderQuota | null> {
  const child = spawnCommand(launch.command, launch.args, {
    env: childEnv(launch.env),
    stdio: ["pipe", "pipe", "ignore"],
    detached: process.platform !== "win32",
  });
  const conn = new AcpConnection((line) => {
    if (child.stdin?.writable) child.stdin.write(line + "\n");
  });
  const lines = new LineSplitter((line) => conn.handleLine(line));
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => lines.push(d));
  child.on("error", (err) => conn.close(err));
  child.on("close", () => conn.close(new Error("codex app-server stopped")));
  const timer = setTimeout(() => conn.close(new Error("codex app-server did not answer")), timeoutMs);
  try {
    await conn.request("initialize", {
      clientInfo: { name: "yume", title: "Yume", version: "usage" },
      capabilities: { experimentalApi: false, requestAttestation: false },
    });
    conn.notify("initialized", {});
    const result = await conn.request<Json>("account/rateLimits/read", {});
    return codexQuota(result?.rateLimits);
  } finally {
    clearTimeout(timer);
    child.stdin?.end();
    killTree(child.pid, "SIGTERM");
  }
}
