import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderQuota, QuotaWindow, QuotaWindowKind } from "@yume/protocol";
import { CliProvider, contentToText, mcpServersJson, safeJson, truncate, type Invocation, type LineParser } from "./cli-provider.ts";
import { CLAUDE_ALIASES, CLAUDE_EFFORTS, prettyModelId } from "./models.ts";
import { classifyTool } from "./tools.ts";
import { readModelUsage, readTokens } from "./tokens.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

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
    defaultModel: "opus",
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    // Native installer (one command to copy, for the daemon's own platform).
    installHint: process.platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash",
  };

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
    if (!promptInArgs) args.push("--input-format", "stream-json");

    switch (ctx.mode) {
      case "approval-required":
        args.push("--permission-mode", "default");
        if (ctx.yumeMcp) args.push("--permission-prompt-tool", ctx.yumeMcp.approvalTool);
        break;
      case "auto-accept-edits":
        args.push("--permission-mode", "acceptEdits");
        break;
      case "full-access":
        args.push("--dangerously-skip-permissions");
        break;
    }
    if (ctx.model) args.push("--model", ctx.model);
    if (ctx.effort) args.push("--effort", ctx.effort);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);

    const servers = mcpServersJson(ctx, { includeYume: true });
    if (Object.keys(servers).length) {
      const file = join(ctx.scratchDir, "claude-mcp.json");
      writeFileSync(file, JSON.stringify({ mcpServers: servers }, null, 2), { mode: 0o600 });
      args.push("--mcp-config", file);
    }

    const native = (a: { mime: string }) => !promptInArgs && IMAGE_MIMES.has(a.mime);
    const text = promptWithAttachments(ctx.prompt, ctx.attachments, native);
    const content: unknown[] = [{ type: "text", text }];
    for (const a of ctx.attachments.filter(native)) {
      content.push({ type: "image", source: { type: "base64", media_type: a.mime, data: readFileSync(a.path).toString("base64") } });
    }
    const stdin = JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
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

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.type) {
      case "system": {
        if (obj.subtype === "init" && typeof obj.session_id === "string") {
          out.push({ type: "session", sessionId: obj.session_id, model: typeof obj.model === "string" ? obj.model : undefined });
        }
        break;
      }
      case "rate_limit_event": {
        const quota = claudeQuota(obj.rate_limit_info);
        if (quota) out.push({ type: "quota", quota });
        break;
      }
      case "stream_event": {
        const ev = (obj.event ?? {}) as Record<string, any>;
        if (ev.type === "message_start" && typeof ev.message?.id === "string") {
          this.currentStreamMessage = ev.message.id;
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
              out.push({ type: "tool.end", toolId: String(b.tool_use_id), output: truncate(contentToText(b.content)), isError: Boolean(b.is_error) });
            }
          }
        }
        break;
      }
      case "result": {
        const models = readModelUsage(obj.modelUsage);
        out.push({
          type: "usage",
          usage: {
            ...readTokens(obj.usage),
            costUsd: typeof obj.total_cost_usd === "number" ? obj.total_cost_usd : undefined,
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

const CLAUDE_WINDOWS: Record<string, QuotaWindowKind> = { five_hour: "5h", seven_day: "week" };

/** `rate_limit_event.rate_limit_info`: utilization per window (5 hours, 7 days), as sent by Claude Code. */
export function claudeQuota(info: unknown, now = Date.now()): ProviderQuota | null {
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
  return { groups: [{ name: null, windows }], plan: null, checkedAt: now };
}

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
