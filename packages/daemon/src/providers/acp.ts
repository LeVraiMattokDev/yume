import type { ChildProcess } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { relative } from "node:path";
import type { ExecutionMode, McpServerConfig, ToolCategory, TurnUsage } from "@yume/protocol";
import spawn from "cross-spawn";
import { truncate } from "./cli-provider.ts";
import { childEnv, KILL_GRACE_MS, killTree, LineSplitter } from "./process.ts";
import { shortPath, unifiedDiff } from "./tools.ts";
import { promptWithAttachments, type ProviderEvent, type StoredAttachment, type TurnContext } from "./types.ts";

/*
 * Client ACP (Agent Client Protocol) : JSON-RPC 2.0 sur l'entrée/sortie standard de l'agent, un message par ligne.
 * Utilisé pour Antigravity (`agy acp`), Gemini CLI (`gemini --acp`) et Cursor (`cursor-agent acp`).
 *
 * Par rapport au mode « headless » de chaque CLI, ACP apporte d'un coup :
 *   - l'injection des serveurs MCP par session (`session/new { mcpServers }`), sans toucher la config globale ;
 *   - les approbations interactives (`session/request_permission` → carte Autoriser/Refuser dans Yume) ;
 *   - les images en ligne, la reprise de session, le choix du mode et du modèle par méthode dédiée.
 * Un processus est lancé par tour ; la session de l'agent est reprise au tour suivant (`session/resume` ou `session/load`).
 */

const PROTOCOL_VERSION = 1;
/** Délai laissé à l'agent pour finir proprement après `session/cancel`. */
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

/** Connexion JSON-RPC ligne à ligne sur les flux d'un processus. */
export class AcpConnection {
  private seq = 0;
  private readonly pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private closedError: Error | null = null;
  onNotification: (method: string, params: Json) => void = () => {};
  onRequest: (method: string, params: Json) => Promise<unknown> = async (method) => {
    throw new RpcFailure(-32601, `Méthode non prise en charge : ${method}`);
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

  /** Une ligne reçue de l'agent. */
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
      // Requête de l'agent : les identifiants peuvent être des chaînes (agy), on les renvoie tels quels.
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
      waiter.reject(new RpcFailure(e.code ?? -32603, e.message ?? "Erreur ACP", e.data));
    } else waiter.resolve(msg.result);
  }

  close(error: Error) {
    this.closedError = error;
    for (const w of this.pending.values()) w.reject(error);
    this.pending.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Traduction des notifications `session/update`                        */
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
  read: "Lecture",
  edit: "Modification",
  delete: "Suppression",
  move: "Déplacement",
  search: "Recherche",
  execute: "Commande",
  fetch: "Web",
  think: "Réflexion",
};

interface ToolState {
  title: string;
  kind: string;
  done: boolean;
}

/** Transforme les `session/update` ACP en événements Yume. Sans état réseau : testable à part. */
export class AcpUpdateMapper {
  private readonly tools = new Map<string, ToolState>();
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
        const meta = ((update._meta as Json | undefined)?.antigravity as Json | undefined)?.turnUsage as Json | undefined;
        if (meta) this.addUsage(meta);
        return;
      }
      default:
        return;
    }
  }

  /** Usage final renvoyé par `session/prompt` (`{ usage: { inputTokens, outputTokens, … } }`). */
  addUsage(u: Json) {
    const input = num(u.inputTokens) ?? num(u.input_tokens);
    const output = num(u.outputTokens) ?? num(u.output_tokens);
    this.usage = { ...this.usage, ...(input !== undefined ? { inputTokens: input } : {}), ...(output !== undefined ? { outputTokens: output } : {}) };
  }

  /** Les outils encore ouverts à la fin du tour sont clos (interruption, agent silencieux). */
  closeOpenTools(reason: string) {
    for (const [toolId, t] of this.tools) {
      if (!t.done) {
        t.done = true;
        this.emit({ type: "tool.end", toolId, output: reason, isError: true });
      }
    }
  }

  private tool(u: Json) {
    const toolId = String(u.toolCallId ?? "");
    if (!toolId) return;
    const known = this.tools.get(toolId);
    const kind = String(u.kind ?? known?.kind ?? "other");
    const content = Array.isArray(u.content) ? (u.content as Json[]) : [];
    const diff = diffFromContent(content, this.cwd);
    const rawTitle = typeof u.title === "string" && u.title.trim() ? u.title.trim() : null;
    const title = rawTitle ? this.title(kind, rawTitle, u) : (known?.title ?? this.title(kind, kind, u));

    // Outils MCP : agy les annonce « MCP Tool <nom> » (kind execute).
    const mcpName = rawTitle?.match(/^MCP Tool\s+(.+)$/i)?.[1];
    const finalTitle = mcpName ? `MCP · ${mcpName}` : title;
    const category: ToolCategory = mcpName ? "mcp" : (KIND_CATEGORY[kind] ?? "other");
    if (!known || rawTitle || diff) {
      // Annonce (ou précision) de l'outil : titre, catégorie, entrée, diff.
      this.emit({
        type: "tool.start",
        toolId,
        name: mcpName ?? kind,
        title: finalTitle,
        category,
        input: u.rawInput,
        ...(diff ? { diff } : {}),
      });
    }
    const state: ToolState = { title: finalTitle, kind, done: known?.done ?? false };
    this.tools.set(toolId, state);

    const status = u.status;
    if ((status === "completed" || status === "failed") && !state.done) {
      state.done = true;
      const output = outputFromContent(content) || stringify(u.rawOutput);
      this.emit({ type: "tool.end", toolId, output: output ? truncate(output) : undefined, isError: status === "failed", ...(diff ? { diff } : {}) });
    }
  }

  private title(kind: string, raw: string, u: Json) {
    const verb = KIND_VERB[kind];
    const location = Array.isArray(u.locations) ? ((u.locations as Json[])[0]?.path as string | undefined) : undefined;
    const target = location ? shortPath(relative(this.cwd, location) || location) : raw;
    if (!verb) return raw;
    // agy titre « File hello.txt » ; on préfère « Modification · hello.txt ».
    return `${verb} · ${target}`;
  }
}

function blockText(content: unknown): string {
  const c = content as Json | undefined;
  return c && c.type === "text" && typeof c.text === "string" ? c.text : "";
}

function diffFromContent(content: Json[], cwd: string): string | undefined {
  const diffs = content.filter((c) => c.type === "diff" && typeof c.path === "string" && typeof c.newText === "string");
  if (!diffs.length) return undefined;
  return diffs
    .map((d) => {
      const path = relative(cwd, String(d.path)) || String(d.path);
      return unifiedDiff(path, typeof d.oldText === "string" ? d.oldText : "", String(d.newText));
    })
    .join("\n");
}

function outputFromContent(content: Json[]): string {
  return content
    .filter((c) => c.type === "content")
    .map((c) => blockText(c.content))
    .filter(Boolean)
    .join("\n");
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
/* Choix du mode, du modèle, des serveurs MCP                           */
/* ------------------------------------------------------------------ */

/** Identifiants de mode ACP candidats pour chaque mode Yume, par ordre de préférence (agy, Gemini, Cursor). */
export const MODE_CANDIDATES: Record<ExecutionMode, string[]> = {
  "approval-required": ["default", "ask", "normal"],
  "auto-accept-edits": ["accept-edits", "acceptEdits", "auto_edit", "autoEdit", "auto-edit", "default"],
  "full-access": ["yolo", "bypassPermissions", "auto-approve", "auto", "agent", "default"],
};

export function pickMode(mode: ExecutionMode, available: { id: string }[]): string | null {
  for (const id of MODE_CANDIDATES[mode]) if (available.some((m) => m.id === id)) return id;
  return null;
}

/**
 * Réponse à `session/request_permission` sans demander à l'utilisateur, selon le mode Yume :
 * accès complet → tout est autorisé ; éditions acceptées → les éditions de fichiers passent.
 * `null` : il faut demander (carte d'approbation).
 */
export function autoPermission(mode: ExecutionMode, toolKind: string | undefined): "allow" | null {
  if (mode === "full-access") return "allow";
  if (mode === "auto-accept-edits" && (toolKind === "edit" || toolKind === "delete" || toolKind === "move")) return "allow";
  return null;
}

/** Choisit l'option correspondant à la décision ; on renvoie toujours l'`optionId` donné par l'agent. */
export function permissionOutcome(decision: "allow" | "deny" | "cancel", options: { optionId: string; kind?: string }[]) {
  if (decision === "cancel") return { outcome: { outcome: "cancelled" } };
  const wanted = decision === "allow" ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const option = wanted.map((k) => options.find((o) => o.kind === k)).find(Boolean);
  return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } };
}

const pairs = (record: Record<string, string> | undefined) => Object.entries(record ?? {}).map(([name, value]) => ({ name, value }));

/** Serveurs MCP au format ACP : stdio (env en tableau) et http (en-têtes en tableau) si l'agent sait les joindre. */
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
/* Tour complet                                                         */
/* ------------------------------------------------------------------ */

export interface AcpTurnOptions {
  launch: AcpLaunch;
  /** Accepte des serveurs MCP http même si l'agent ne l'annonce pas. */
  acceptsHttpMcp?: boolean;
  /** Préférer `session/resume` (sans rejouer l'historique) à `session/load`. */
  preferResume?: boolean;
  /** Message d'aide si l'agent exige une connexion. */
  loginHint: string;
  clientVersion: string;
}

/**
 * Joue un tour ACP : lance l'agent, ouvre ou reprend la session, règle mode et modèle, envoie le prompt,
 * relaie le flux et les demandes d'approbation, puis arrête le processus.
 */
export async function runAcpTurn(ctx: TurnContext, opts: AcpTurnOptions): Promise<void> {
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

  const exited = new Promise<void>((resolve) => {
    child.on("close", (code, signal) => {
      lines.flush();
      conn.close(new Error(exitMessage(code, signal, stderrTail)));
      resolve();
    });
    child.on("error", (err) => {
      conn.close(err);
      resolve();
    });
  });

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
    if (method !== "session/request_permission") throw new RpcFailure(-32601, `Méthode non prise en charge : ${method}`);
    const toolCall = (params.toolCall ?? {}) as Json;
    const options = (Array.isArray(params.options) ? params.options : []) as { optionId: string; kind?: string }[];
    if (ctx.signal.aborted) return permissionOutcome("cancel", options);
    // L'outil concerné apparaît dans le fil avant la carte d'approbation.
    mapper.apply({ ...toolCall, sessionUpdate: "tool_call_update" });
    const kind = typeof toolCall.kind === "string" ? toolCall.kind : undefined;
    const auto = autoPermission(ctx.mode, kind);
    if (auto) return permissionOutcome(auto, options);
    const title = typeof toolCall.title === "string" && toolCall.title ? toolCall.title : (kind ?? "Action de l'agent");
    let cancel!: () => void;
    const cancelled = new Promise<"cancel">((r) => (cancel = () => r("cancel")));
    pendingPermissions.add(cancel);
    try {
      const decision = await Promise.race([ctx.requestApproval({ toolName: kind ?? "tool", title, input: toolCall.rawInput }), cancelled]);
      return permissionOutcome(ctx.signal.aborted ? "cancel" : decision, options);
    } finally {
      pendingPermissions.delete(cancel);
    }
  };

  let promptDone = false;
  const onAbort = () => {
    if (sessionId) conn.notify("session/cancel", { sessionId });
    for (const cancel of pendingPermissions) cancel();
    // L'agent doit rendre la main (stopReason « cancelled ») ; sinon on arrête le processus.
    setTimeout(() => {
      if (!promptDone) stop(child);
    }, CANCEL_TIMEOUT_MS).unref();
  };
  ctx.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const init = await conn.request<Json>("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "yume", title: "Yume", version: opts.clientVersion },
    });
    const caps = (init.agentCapabilities ?? {}) as Json;
    const httpMcp = Boolean((caps.mcpCapabilities as Json | undefined)?.http) || Boolean(opts.acceptsHttpMcp);
    const imageSupport = Boolean((caps.promptCapabilities as Json | undefined)?.image);
    const sessionCaps = (caps.sessionCapabilities ?? {}) as Json;
    const mcpServers = acpMcpServers(ctx.mcpServers, ctx.yumeMcp, httpMcp);

    // Session : reprise si possible, sinon nouvelle.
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
          ctx.emit({ type: "raw", data: `[yume] reprise de session impossible (${(err as Error).message}), nouvelle session\n` });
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
      if (!sessionId) throw new Error("L'agent n'a pas ouvert de session ACP.");
    }
    ctx.emit({ type: "session", sessionId, ...(ctx.model ? { model: ctx.model } : {}) });

    // Mode d'exécution.
    const modes = (session?.modes ?? {}) as { currentModeId?: string; availableModes?: { id: string }[] };
    const wantedMode = pickMode(ctx.mode, modes.availableModes ?? []);
    if (wantedMode && wantedMode !== modes.currentModeId) {
      await conn.request("session/set_mode", { sessionId, modeId: wantedMode }).catch((err: Error) => {
        ctx.emit({ type: "raw", data: `[yume] mode ${wantedMode} refusé : ${err.message}\n` });
      });
    }

    // Modèle : liste « models » (identifiants combinés) ou option de configuration « model ».
    if (ctx.model) await setModel(conn, sessionId, ctx.model, session ?? {}, ctx);

    if (ctx.signal.aborted) return;
    const result = await conn.request<Json>("session/prompt", { sessionId, prompt: promptBlocks(ctx, imageSupport) });
    promptDone = true;
    if (result?.usage) mapper.addUsage(result.usage as Json);
    if (Object.keys(mapper.usage).length) ctx.emit({ type: "usage", usage: mapper.usage });
    const stop = result?.stopReason;
    if (stop === "refusal") ctx.emit({ type: "text", text: "_L'agent a refusé de poursuivre._" });
    else if (stop === "max_tokens" || stop === "max_turn_requests") ctx.emit({ type: "text", text: "_Tour arrêté : limite de l'agent atteinte._" });
  } catch (err) {
    if (ctx.signal.aborted) return;
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    promptDone = true;
    ctx.signal.removeEventListener("abort", onAbort);
    mapper.closeOpenTools(ctx.signal.aborted ? "Interrompu" : "Terminé sans résultat");
    child.stdin?.end();
    stop(child);
    await exited;
  }
}

async function setModel(conn: AcpConnection, sessionId: string, model: string, session: Json, ctx: TurnContext) {
  const models = (session.models ?? {}) as { currentModelId?: string; availableModels?: { modelId: string }[] };
  const configOptions = (Array.isArray(session.configOptions) ? session.configOptions : []) as Json[];
  const option = configOptions.find((o) => o.id === "model" || o.category === "model");
  const optionValues = Array.isArray(option?.options) ? (option.options as Json[]).map((o) => String(o.value)) : [];
  try {
    if (models.availableModels?.some((m) => m.modelId === model)) {
      if (models.currentModelId !== model) await conn.request("session/set_model", { sessionId, modelId: model });
    } else if (option && optionValues.includes(model)) {
      if (option.currentValue !== model) await conn.request("session/set_config_option", { sessionId, configId: option.id, value: model });
    } else {
      ctx.emit({ type: "raw", data: `[yume] modèle ${model} inconnu de l'agent, modèle par défaut conservé\n` });
    }
  } catch (err) {
    ctx.emit({ type: "raw", data: `[yume] changement de modèle refusé : ${(err as Error).message}\n` });
  }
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
  return `L'agent s'est arrêté (${signal ?? `code ${code}`})${tail ? ` : ${tail}` : ""}`;
}
