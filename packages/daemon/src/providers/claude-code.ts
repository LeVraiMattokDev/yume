import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CliProvider, contentToText, mcpServersJson, safeJson, truncate, type Invocation, type LineParser } from "./cli-provider.ts";
import { classifyTool } from "./tools.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Claude Code en mode headless :
 *   claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages
 *          [--model M] [--resume SID] [--mcp-config fichier] [--permission-mode …]
 * Le message utilisateur arrive en NDJSON sur stdin (texte + images en base64).
 */
export class ClaudeCodeProvider extends CliProvider {
  readonly descriptor = {
    id: "claude-code",
    label: "Claude Code",
    command: process.env.YUME_CLAUDE_BIN ?? "claude",
    models: [
      { id: "opus", label: "Opus", hint: "Le plus capable" },
      { id: "sonnet", label: "Sonnet", hint: "Équilibré" },
      { id: "haiku", label: "Haiku", hint: "Rapide" },
    ],
    defaultModel: "opus",
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    installHint: "npm install -g @anthropic-ai/claude-code",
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
  /** Messages API dont le texte a déjà été streamé via stream_event (on ignore alors le bloc final). */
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
        const usage = (obj.usage ?? {}) as Record<string, number>;
        out.push({
          type: "usage",
          usage: {
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            costUsd: typeof obj.total_cost_usd === "number" ? obj.total_cost_usd : undefined,
            durationMs: typeof obj.duration_ms === "number" ? obj.duration_ms : undefined,
          },
        });
        if (obj.is_error || (typeof obj.subtype === "string" && obj.subtype.startsWith("error"))) {
          out.push({ type: "error", message: typeof obj.result === "string" && obj.result ? obj.result : `Claude Code : ${String(obj.subtype)}` });
        }
        break;
      }
    }
    return out;
  }
}
