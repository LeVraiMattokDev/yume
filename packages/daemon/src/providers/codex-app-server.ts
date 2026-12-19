import type { ChildProcess } from "node:child_process";
import { isAbsolute, relative } from "node:path";
import type { ExecutionMode, ToolCategory, TurnUsage } from "@yume/protocol";
import spawn from "cross-spawn";
import { AcpConnection, type AcpLaunch } from "./acp.ts";
import { truncate } from "./cli-provider.ts";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter } from "./process.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

/*
 * Codex via `codex app-server` : JSON-RPC 2.0 sur stdio, comme ACP mais avec le vocabulaire de Codex
 * (thread/start|resume, turn/start, turn/interrupt, item/*, demandes d'approbation par élément).
 *
 * Par rapport à `codex exec --json`, on gagne :
 *   - les approbations interactives (commande, modification de fichiers, appel MCP) ;
 *   - un vrai mode « approbation requise » (politique `untrusted`), au lieu d'une simple lecture seule ;
 *   - l'interruption propre (`turn/interrupt`) et le texte en streaming.
 * Un processus par tour ; le thread Codex est repris au tour suivant (`thread/resume`).
 */

type Json = Record<string, any>;

/** Délai laissé à Codex pour clore le tour après `turn/interrupt`. */
const INTERRUPT_TIMEOUT_MS = 5000;

/** Politique d'approbation et bac à sable par mode d'exécution. */
export const CODEX_POLICY: Record<ExecutionMode, { approvalPolicy: string; sandbox: string }> = {
  "approval-required": { approvalPolicy: "untrusted", sandbox: "read-only" },
  "auto-accept-edits": { approvalPolicy: "on-request", sandbox: "workspace-write" },
  "full-access": { approvalPolicy: "never", sandbox: "danger-full-access" },
};

/** Serveurs MCP (Yume compris) dans la configuration du thread Codex : `mcp_servers.<nom>`. */
export function codexMcpConfig(ctx: Pick<TurnContext, "mcpServers" | "yumeMcp">): Record<string, Json> {
  const config: Record<string, Json> = {};
  const clean = (v: Json) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  for (const s of ctx.mcpServers) {
    const name = s.name.replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
    config[`mcp_servers.${name}`] =
      s.transport.type === "stdio"
        ? clean({ command: s.transport.command, args: s.transport.args ?? [], env: s.transport.env })
        : clean({ url: s.transport.url, http_headers: s.transport.headers });
  }
  if (ctx.yumeMcp) config["mcp_servers.yume"] = { url: ctx.yumeMcp.url, http_headers: ctx.yumeMcp.headers };
  return config;
}

/** Chemin relatif au dossier de travail quand il s'y trouve. */
const shortPath = (path: string, cwd: string) => {
  if (!path || !isAbsolute(path)) return path;
  const rel = relative(cwd, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
};

const short = (s: string, n = 72) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Retire l'enveloppe `/bin/bash -lc '…'` que Codex ajoute autour des commandes. */
export function plainCommand(command: string) {
  const m = /^(?:\/\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim());
  return m?.[2] ?? command;
}

/** Transforme les notifications `item/*` de Codex en événements Yume. Sans état réseau : testable à part. */
export class CodexItemMapper {
  private readonly tools = new Map<string, { title: string; done: boolean }>();
  private readonly streamed = new Set<string>();
  private wroteText = false;
  private lastOutput = 0;
  private lastInput: number | undefined;

  constructor(
    private readonly cwd: string,
    private readonly emit: (e: ProviderEvent) => void,
  ) {}

  get usage(): TurnUsage {
    return this.lastInput === undefined ? {} : { inputTokens: this.lastInput, outputTokens: this.lastOutput };
  }

  titleOf(itemId: string) {
    return this.tools.get(itemId)?.title;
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
        const last = (p.tokenUsage?.last ?? {}) as Json;
        if (typeof last.inputTokens === "number") this.lastInput = last.inputTokens;
        if (typeof last.outputTokens === "number") this.lastOutput += last.outputTokens;
        return;
      }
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
        // Texte complet si aucun fragment n'a été streamé pour ce message.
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
        this.tool(id, "shell", `Commande · ${short(command)}`, category, { command, cwd: item.cwd });
        if (completed) {
          const failed = item.status === "failed" || item.status === "declined" || (typeof item.exitCode === "number" && item.exitCode !== 0);
          const output = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : item.status === "declined" ? "Refusé" : undefined;
          this.end(id, { output: output === undefined ? undefined : truncate(output), isError: failed });
        }
        return;
      }
      case "fileChange": {
        const changes = Array.isArray(item.changes) ? (item.changes as { path: string; kind?: { type?: string }; diff?: string }[]) : [];
        const paths = changes.map((c) => shortPath(c.path, this.cwd));
        const diff = changes.map((c) => fileDiff(c.path, this.cwd, c.kind?.type, c.diff ?? "")).join("\n") || undefined;
        this.tool(id, "file_change", `Modification · ${short(paths.join(", ")) || "fichiers"}`, "edit", { changes: changes.map((c) => ({ path: c.path, kind: c.kind?.type })) }, diff);
        if (completed) this.end(id, { output: changes.map((c, i) => `${c.kind?.type ?? "update"} ${paths[i]}`).join("\n"), isError: item.status === "failed" || item.status === "declined", diff });
        return;
      }
      case "mcpToolCall": {
        this.tool(id, "mcp", `MCP · ${item.server ?? "?"} · ${item.tool ?? "?"}`, "mcp", item.arguments);
        if (completed) {
          const result = item.result as { content?: Json[] } | null;
          const text = result?.content?.map((c) => (typeof c.text === "string" ? c.text : JSON.stringify(c))).join("\n");
          this.end(id, { output: text ? truncate(text) : item.error ? String(item.error.message ?? item.error) : undefined, isError: item.status === "failed" });
        }
        return;
      }
      case "dynamicToolCall":
        this.tool(id, String(item.tool ?? "tool"), `Outil · ${item.tool ?? "?"}`, "other", item.arguments);
        if (completed) this.end(id, { isError: item.success === false });
        return;
      case "webSearch": {
        const query = typeof item.query === "string" ? item.query : "";
        this.tool(id, "web_search", `Recherche web${query ? ` · ${short(query)}` : ""}`, "web", { query });
        if (completed) this.end(id, {});
        return;
      }
      case "imageView":
        this.tool(id, "image_view", `Image · ${shortPath(String(item.path ?? ""), this.cwd)}`, "read", { path: item.path });
        if (completed) this.end(id, {});
        return;
      case "contextCompaction":
        if (completed) this.emit({ type: "raw", data: "[codex] contexte compacté\n" });
        return;
    }
  }

  private tool(id: string, name: string, title: string, category: ToolCategory, input: unknown, diff?: string) {
    const known = this.tools.get(id);
    if (known && known.title === title && !diff) return;
    this.tools.set(id, { title, done: known?.done ?? false });
    this.emit({ type: "tool.start", toolId: id, name, title, category, input, ...(diff ? { diff } : {}) });
  }

  private end(id: string, e: { output?: string; isError?: boolean; diff?: string }) {
    const t = this.tools.get(id);
    if (!t || t.done) return;
    t.done = true;
    this.emit({ type: "tool.end", toolId: id, ...e });
  }

  /** Ferme les outils restés ouverts (tour interrompu ou en échec). */
  closeOpenTools(reason: string) {
    for (const [id, t] of this.tools) if (!t.done) this.end(id, { output: reason, isError: true });
  }
}

/** Codex fournit des hunks sans en-tête ; on y ajoute `---`/`+++` pour le panneau de diff. */
function fileDiff(path: string, cwd: string, kind: string | undefined, body: string) {
  const rel = shortPath(path, cwd);
  if (body.startsWith("---") || body.startsWith("diff ")) return body;
  const from = kind === "add" ? "/dev/null" : `a/${rel}`;
  const to = kind === "delete" ? "/dev/null" : `b/${rel}`;
  if (!body.includes("@@") && body) {
    // Fichier ajouté ou supprimé : Codex donne le contenu brut.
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
  /** Surcharge du bac à sable (`YUME_CODEX_SANDBOX`). */
  sandbox?: string;
}

/** Joue un tour Codex via `codex app-server`. */
export async function runCodexAppServerTurn(ctx: TurnContext, opts: CodexAppServerOptions): Promise<void> {
  const child = spawn(opts.launch.command, opts.launch.args, {
    cwd: ctx.cwd,
    env: childEnv(opts.launch.env),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    detached: process.platform !== "win32",
  }) as ChildProcess;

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
    child.on("close", (code, signal) => {
      lines.flush();
      const tail = stderrTail.trim().split("\n").slice(-3).join(" ").slice(-400);
      const err = new Error(`Codex s'est arrêté (${signal ?? `code ${code}`})${tail ? ` : ${tail}` : ""}`);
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
    if (method === "error" && params.willRetry === false && params.error?.message) {
      ctx.emit({ type: "raw", data: `[codex] ${params.error.message}\n` });
      return;
    }
    mapper.notification(method, params);
  };

  const ask = async (toolName: string, title: string, input: unknown) => {
    if (ctx.signal.aborted) return "cancel" as const;
    let cancel!: () => void;
    const cancelled = new Promise<"cancel">((r) => (cancel = () => r("cancel")));
    pendingApprovals.add(cancel);
    try {
      const d = await Promise.race([ctx.requestApproval({ toolName, title, input }), cancelled]);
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
        const title = `${p.reason ? `${p.reason} — ` : ""}Commande · ${short(command)}`;
        return decision(await ask("shell", title, { command, cwd: p.cwd, reason: p.reason ?? undefined }));
      }
      case "item/fileChange/requestApproval": {
        const title = mapper.titleOf(String(p.itemId)) ?? "Modification de fichiers";
        return decision(await ask("file_change", p.reason ? `${title} — ${p.reason}` : title, { itemId: p.itemId, reason: p.reason ?? undefined }));
      }
      case "mcpServer/elicitation/request": {
        // Confirmation simple (ex. appel d'outil MCP) : un formulaire sans champ obligatoire.
        const schema = (p.requestedSchema ?? {}) as Json;
        const simple = p.mode !== "url" && !(Array.isArray(schema.required) && schema.required.length);
        if (!simple) return { action: "decline", content: null, _meta: null };
        const d = await ask("mcp", `MCP · ${p.serverName ?? "?"} — ${short(String(p.message ?? "confirmation"), 120)}`, { server: p.serverName, message: p.message });
        return { action: d === "allow" ? "accept" : d === "deny" ? "decline" : "cancel", content: d === "allow" ? {} : null, _meta: null };
      }
      case "item/permissions/requestApproval":
        // Élargissement des permissions du bac à sable : refusé (changer de mode dans Yume à la place).
        ctx.emit({ type: "raw", data: `[yume] demande d'élargissement des permissions refusée${p.reason ? ` (${p.reason})` : ""}\n` });
        return { permissions: {}, scope: "turn" };
      case "item/tool/requestUserInput":
        return { answers: {} };
      default:
        throw new Error(`Méthode non prise en charge : ${method}`);
    }
  };

  const onAbort = () => {
    for (const cancel of pendingApprovals) cancel();
    if (threadId && turnId) conn.request("turn/interrupt", { threadId, turnId }).catch(() => {});
    setTimeout(() => turnDone(new Error("interrompu")), INTERRUPT_TIMEOUT_MS).unref();
  };
  ctx.signal.addEventListener("abort", onAbort, { once: true });

  const policy = CODEX_POLICY[ctx.mode];
  const sandbox = opts.sandbox ?? policy.sandbox;
  const threadParams = {
    cwd: ctx.cwd,
    approvalPolicy: policy.approvalPolicy,
    sandbox,
    config: codexMcpConfig(ctx),
    ...(ctx.model ? { model: ctx.model } : {}),
  };

  try {
    await conn.request("initialize", {
      clientInfo: { name: "yume", title: "Yume", version: opts.clientVersion },
      capabilities: { experimentalApi: false, requestAttestation: false },
    });
    conn.notify("initialized", {});

    let thread: Json | null = null;
    if (ctx.sessionId) {
      try {
        thread = await conn.request<Json>("thread/resume", { threadId: ctx.sessionId, ...threadParams, excludeTurns: true });
      } catch (err) {
        ctx.emit({ type: "raw", data: `[yume] reprise du thread Codex impossible (${(err as Error).message}), nouveau thread\n` });
      }
    }
    thread ??= await conn.request<Json>("thread/start", threadParams).catch((err: Error) => {
      throw /auth|login|sign in|api key/i.test(err.message) ? new Error("Codex n'est pas connecté : lancez « codex login ».") : err;
    });
    threadId = String(thread.thread?.id ?? "");
    if (!threadId) throw new Error("Codex n'a pas ouvert de thread.");
    ctx.emit({ type: "session", sessionId: threadId, ...(thread.model ? { model: String(thread.model) } : {}) });

    if (ctx.signal.aborted) return;
    const isImage = (a: { isImage: boolean }) => a.isImage;
    const input = [
      { type: "text", text: promptWithAttachments(ctx.prompt, ctx.attachments, isImage), text_elements: [] },
      ...ctx.attachments.filter(isImage).map((a) => ({ type: "localImage", path: a.path })),
    ];
    const started = await conn.request<Json>("turn/start", { threadId, input });
    turnId = String(started.turn?.id ?? "") || null;
    if (ctx.signal.aborted && turnId) conn.request("turn/interrupt", { threadId, turnId }).catch(() => {});

    const turn = await turnResult;
    if (Object.keys(mapper.usage).length) ctx.emit({ type: "usage", usage: mapper.usage });
    if (ctx.signal.aborted) return;
    if (turn instanceof Error) throw turn;
    if (turn.status === "failed") throw new Error(String(turn.error?.message ?? "Codex : échec du tour"));
  } catch (err) {
    if (ctx.signal.aborted) return;
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    ctx.signal.removeEventListener("abort", onAbort);
    mapper.closeOpenTools(ctx.signal.aborted ? "Interrompu" : "Terminé sans résultat");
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
