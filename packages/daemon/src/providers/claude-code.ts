import { imageBlock, imageResult } from "./images.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARTIFACT_WRITES, type ContextUsage, type ModelOption, type ProviderQuota, type QuotaWindow, type QuotaWindowKind } from "@yume/protocol";
import { CLAUDE_FREE_TOOLS } from "../mcp/free-tools.ts";
import { mergeAliases, newestOpus, readClaudeCatalog } from "./claude-catalog.ts";
import { CliProvider, contentToText, mcpServersJson, safeJson, type Invocation, type LineParser } from "./cli-provider.ts";
import { CLAUDE_ALIASES, CLAUDE_EFFORTS, prettyModelId } from "./models.ts";
import { classifyTool } from "./tools.ts";
import { readModelUsage, readTokens } from "./tokens.ts";
import { APPROVAL_MS, promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

/** Keep ordinary results unchanged. Mixed results can include JSON beside the image blocks. */
function toolResult(content: unknown) {
  const images = imageResult(content);
  if (!images) return { output: contentToText(content) };
  const blocks = Array.isArray(content) ? content : [content];
  const lines = blocks.map((block) => {
    if (typeof block === "string") return /^data:image\//i.test(block) ? "" : block;
    if (block?.type === "text" && typeof block.text === "string") return block.text;
    return JSON.stringify(block, (_, value) => {
      if (typeof value === "string" && /^data:image\//i.test(value)) return undefined;
      if (value && typeof value === "object" && imageBlock(value)) return typeof value.text === "string" ? value.text : undefined;
      return value;
    });
  });
  return { imageSources: images.imageSources, output: lines.filter(Boolean).join("\n") };
}

/** Asked before each message: the CLI answers from what it knows, without a model request. */
const CONTEXT_REQUEST = JSON.stringify({ type: "control_request", request_id: "context", request: { subtype: "get_context_usage" } });

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Built-in tools of a Baku. No terminal: a page could talk it into using one. It opens pages in its own browser. */
const CONFINED_TOOLS = ["WebSearch", "Read", "Write", "Edit", "Glob", "Grep"];

/** Instructions it would read again in every conversation: a page must not get to write them (see edits.ts). */
const AGENT_FILES = ["Edit(CLAUDE.md)", "Edit(CLAUDE.local.md)", "Edit(AGENTS.md)"];

/**
 * Claude Code gives up on a server that stays silent for five minutes, and an approval is silent until
 * the user answers. This also raises that limit (Claude Code 2.1.203 or later). A minute more than Yume waits:
 * a request that expires is then a refusal, not a failed call.
 */
const YUME_TIMEOUT_MS = APPROVAL_MS + 60_000;

/** Calls announced as soon as Claude starts to write them: a whole page takes a while, and the user sees that it is coming. */
const LONG_CALLS: string[] = Object.values(ARTIFACT_WRITES);

/**
 * Claude Code in headless mode:
 *   claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
 *          [--model M] [--effort E] [--resume SID] [--mcp-config file] [--permission-mode …]
 * The user message arrives as NDJSON on stdin (text + base64 images).
 */
export class ClaudeCodeProvider extends CliProvider {
  readonly descriptor = {
    id: "claude-code",
    label: "Claude Code",
    command: process.env.YUME_CLAUDE_BIN ?? "claude",
    // Aliases always point to the latest model; the label shows the exact one (learned from the CLI).
    models: CLAUDE_ALIASES.map(({ alias, fallback, hint }) => ({
      id: alias,
      label: prettyModelId(fallback),
      resolved: fallback,
      ...(hint ? { hint } : {}),
      efforts: CLAUDE_EFFORTS,
    })),
    // Read each time: new threads start on a new Opus as soon as the account has it.
    get defaultModel() {
      return newestOpus(readClaudeCatalog()) ?? "opus";
    },
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true, compact: true },
    // Native installer (one command to copy, for the daemon's own platform).
    installHint: process.platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash",
  };

  /** Every model of the account, when Claude Code has listed them, and the aliases. */
  async listModels(): Promise<ModelOption[]> {
    return [...this.descriptor.models, ...readClaudeCatalog()];
  }

  shapeModels(models: ModelOption[]): ModelOption[] {
    return mergeAliases(models);
  }

  protected override readonly carriesInstructions = true;

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
    if (!promptInArgs) args.push("--input-format", "stream-json");

    switch (ctx.mode) {
      case "approval-required":
        args.push("--permission-mode", "default");
        break;
      case "auto-accept-edits":
        args.push("--permission-mode", "acceptEdits");
        break;
      case "full-access":
        args.push("--dangerously-skip-permissions");
        break;
    }
    // Without this tool, `claude -p` refuses whatever its mode does not allow, and nobody is asked.
    if (ctx.mode !== "full-access" && ctx.yumeMcp) {
      args.push("--permission-prompt-tool", ctx.yumeMcp.approvalTool);
      if (!ctx.confined) args.push("--allowedTools", CLAUDE_FREE_TOOLS.join(","));
    }
    if (ctx.model) args.push("--model", ctx.model);
    if (ctx.effort) args.push("--effort", ctx.effort);
    // One line on Windows: a batch file launcher would cut the argument at the first line break.
    if (ctx.instructions) args.push("--append-system-prompt", process.platform === "win32" ? ctx.instructions.replace(/\n/g, " ") : ctx.instructions);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);
    if (ctx.textOnly) args.push("--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--tools", "");
    else if (ctx.confined) args.push("--strict-mcp-config", "--disable-slash-commands", "--tools", CONFINED_TOOLS.join(","), "--allowedTools", "mcp__yume,WebSearch", "--disallowedTools", AGENT_FILES.join(","));

    const servers = mcpServersJson(ctx, { includeYume: true, yumeTimeoutMs: YUME_TIMEOUT_MS });
    if (Object.keys(servers).length) {
      const file = join(ctx.scratchDir, "claude-mcp.json");
      writeFileSync(file, JSON.stringify({ mcpServers: servers }, null, 2), { mode: 0o600 });
      args.push("--mcp-config", file);
    }

    const native = (a: { mime: string }) => !promptInArgs && IMAGE_MIMES.has(a.mime);
    const text = ctx.compact ? "/compact" : promptWithAttachments(ctx.prompt, ctx.attachments, native);
    const content: unknown[] = [{ type: "text", text }];
    for (const a of ctx.attachments.filter(native)) {
      content.push({ type: "image", source: { type: "base64", media_type: a.mime, data: readFileSync(a.path).toString("base64") } });
    }
    const stdin = `${CONTEXT_REQUEST}\n${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
    return { args, stdin, promptArgs: [text] };
  }

  protected createParser(): LineParser {
    return new ClaudeStreamParser();
  }
}

export class ClaudeStreamParser implements LineParser {
  /** API messages whose text was already streamed via stream_event (the final block is then ignored). */
  private streamedMessages = new Set<string>();
  private currentStreamMessage: string | null = null;
  private model: string | null = null;
  /** Tokens of the system prompt, tools, memory...: a compaction leaves them in place. */
  private fixedTokens: number | null = null;

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.type) {
      case "system": {
        if (obj.subtype === "init" && typeof obj.session_id === "string") {
          if (typeof obj.model === "string") this.model = obj.model;
          out.push({ type: "session", sessionId: obj.session_id, model: this.model ?? undefined });
        } else if (obj.subtype === "status" && obj.status === "compacting") {
          out.push({ type: "compaction", status: "running" });
        } else if (obj.subtype === "status" && obj.compact_result && obj.compact_result !== "success") {
          out.push({ type: "compaction", status: "failed" });
        } else if (obj.subtype === "compact_boundary") {
          const meta = (obj.compact_metadata ?? {}) as { pre_tokens?: number; post_tokens?: number };
          // `post_tokens` only counts the summary and the messages kept.
          const after = typeof meta.post_tokens === "number" && this.fixedTokens !== null ? meta.post_tokens + this.fixedTokens : undefined;
          out.push({ type: "compaction", status: "done", beforeTokens: meta.pre_tokens, afterTokens: after });
        }
        break;
      }
      case "control_response": {
        const context = claudeContext((obj.response as { response?: unknown } | undefined)?.response);
        if (!context) break;
        this.fixedTokens = context.fixed?.reduce((n, f) => n + f.tokens, 0) ?? null;
        out.push({ type: "window", ...context });
        break;
      }
      case "rate_limit_event": {
        const quota = claudeQuota(obj.rate_limit_info, this.model);
        if (quota) out.push({ type: "quota", quota });
        break;
      }
      case "stream_event": {
        const ev = (obj.event ?? {}) as Record<string, any>;
        if (ev.type === "message_start" && typeof ev.message?.id === "string") {
          if (!this.currentStreamMessage) out.push({ type: "submitted" });
          this.currentStreamMessage = ev.message.id;
        } else if (ev.type === "content_block_start" && LONG_CALLS.includes(ev.content_block?.name)) {
          const { id, name } = ev.content_block as { id: string; name: string };
          out.push({ type: "tool.start", toolId: id, name, ...classifyTool(name, undefined) });
        } else if (ev.type === "message_delta" && ev.usage && !obj.parent_tool_use_id) {
          // A sub-agent's messages fill its own window, not this one.
          const t = readTokens(ev.usage);
          const used = (t.inputTokens ?? 0) + (t.cacheReadTokens ?? 0) + (t.cacheWriteTokens ?? 0) + (t.outputTokens ?? 0);
          if (used) out.push({ type: "window", usedTokens: used });
        } else if (ev.type === "content_block_delta") {
          if (ev.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
            if (this.currentStreamMessage) this.streamedMessages.add(this.currentStreamMessage);
            out.push({ type: "text.delta", text: ev.delta.text });
          } else if (ev.delta?.type === "thinking_delta" && typeof ev.delta.thinking === "string") {
            out.push({ type: "reasoning.delta", text: ev.delta.thinking });
          }
        }
        break;
      }
      case "assistant": {
        const message = (obj.message ?? {}) as { id?: string; content?: unknown[] };
        const streamed = message.id ? this.streamedMessages.has(message.id) : false;
        for (const block of message.content ?? []) {
          const b = block as Record<string, any>;
          if (b.type === "text" && typeof b.text === "string" && !streamed) {
            out.push({ type: "text", text: b.text });
          } else if (b.type === "tool_use") {
            const d = classifyTool(String(b.name), b.input);
            out.push({ type: "tool.start", toolId: String(b.id), name: String(b.name), input: b.input, ...d });
          }
        }
        break;
      }
      case "user": {
        const message = (obj.message ?? {}) as { content?: unknown };
        if (Array.isArray(message.content)) {
          for (const block of message.content) {
            const b = block as Record<string, any>;
            if (b.type === "tool_result") {
              out.push({ type: "tool.end", toolId: String(b.tool_use_id), ...toolResult(b.content), isError: Boolean(b.is_error) });
            }
          }
        }
        break;
      }
      case "result": {
        const models = readModelUsage(obj.modelUsage);
        const size = (obj.modelUsage as Record<string, { contextWindow?: unknown }> | undefined)?.[this.model ?? ""]?.contextWindow;
        if (typeof size === "number") out.push({ type: "window", windowTokens: size });
        out.push({
          type: "usage",
          cumulative: true,
          usage: {
            ...readTokens(obj.usage),
            costUsd: typeof obj.total_cost_usd === "number" ? obj.total_cost_usd : undefined,
            apiMs: typeof obj.duration_api_ms === "number" ? obj.duration_api_ms : undefined,
            durationMs: typeof obj.duration_ms === "number" ? obj.duration_ms : undefined,
            ...(models ? { models } : {}),
          },
        });
        if (obj.is_error || (typeof obj.subtype === "string" && obj.subtype.startsWith("error"))) {
          out.push({ type: "error", message: typeof obj.result === "string" && obj.result ? obj.result : `Claude Code: ${String(obj.subtype)}` });
        }
        break;
      }
    }
    return out;
  }
}

/** Answer to `get_context_usage`: what fills the window, by category. */
export function claudeContext(raw: unknown): ContextUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>;
  const size = r.rawMaxTokens ?? r.maxTokens;
  if (typeof r.totalTokens !== "number" || typeof size !== "number") return null;
  const categories = (Array.isArray(r.categories) ? r.categories : []) as { id?: unknown; kind?: unknown; tokens?: unknown }[];
  const fixed = categories.flatMap((c) => (c.kind === "used" && c.id !== "messages" && typeof c.id === "string" && typeof c.tokens === "number" && c.tokens > 0 ? [{ id: c.id, tokens: c.tokens }] : []));
  return {
    usedTokens: r.totalTokens,
    windowTokens: size,
    ...(r.isAutoCompactEnabled && typeof r.autoCompactThreshold === "number" ? { compactAt: r.autoCompactThreshold } : {}),
    fixed,
  };
}

const CLAUDE_WINDOWS: Record<string, QuotaWindowKind> = { five_hour: "5h", seven_day: "week" };

/** "claude-fable-5-2" → "Fable": limits follow the family, not the version. */
function familyOf(model: string | null): string | null {
  const family = /^claude-([a-z]+)/.exec(model ?? "")?.[1];
  return family ? prettyModelId(family) : null;
}

/**
 * `rate_limit_event.rate_limit_info`: utilization per window (5 hours, 7 days), as sent by Claude Code.
 * Some models also have a limit of their own (`usageScopes`), known by an opaque id. The one the
 * request counted toward (`claimed`) belongs to `model`; the others are named from earlier turns.
 */
export function claudeQuota(info: unknown, model: string | null = null, now = Date.now()): ProviderQuota | null {
  if (!info || typeof info !== "object") return null;
  const i = info as Record<string, any>;
  const windows: QuotaWindow[] = [];
  const unified = (i.unifiedWindows ?? {}) as Record<string, { utilization?: unknown; resetsAt?: unknown }>;
  for (const [key, w] of Object.entries(unified)) {
    const kind = CLAUDE_WINDOWS[key];
    if (!kind || typeof w?.utilization !== "number") continue;
    windows.push({ kind, usedFraction: clamp01(w.utilization), resetsAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null });
  }
  if (!windows.length && typeof i.utilization === "number" && CLAUDE_WINDOWS[i.rateLimitType]) {
    windows.push({ kind: CLAUDE_WINDOWS[i.rateLimitType]!, usedFraction: clamp01(i.utilization), resetsAt: typeof i.resetsAt === "number" ? i.resetsAt * 1000 : null });
  }
  if (!windows.length) return null;
  windows.sort((a, b) => (a.kind === "5h" ? -1 : b.kind === "5h" ? 1 : 0));
  const week = windows.find((w) => w.kind === "week");
  const addScope = (id: unknown, raw: unknown, name: string | null) => {
    const s = raw as { utilization?: unknown; resets_at?: unknown } | null;
    if (typeof id !== "string" || typeof s?.utilization !== "number") return;
    const resetsAt = typeof s.resets_at === "number" ? s.resets_at * 1000 : null;
    windows.push({ kind: week && resetsAt === week.resetsAt ? "week" : "other", usedFraction: clamp01(s.utilization), resetsAt, scope: { id, name } });
  };
  const claimed = i.usageScopes?.claimed;
  addScope(claimed?.usage_scope, claimed, familyOf(model));
  for (const [id, s] of Object.entries(i.usageScopes?.others ?? {})) addScope(id, s, null);
  return { groups: [{ name: null, windows }], plan: null, checkedAt: now };
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
