import { CliProvider, contentToText, describeTool, safeJson, type Invocation, type LineParser } from "./cli-provider.ts";
import type { ProviderEvent, TurnContext } from "./types.ts";

/**
 * Claude Code en mode headless :
 *   claude -p --output-format stream-json --verbose --include-partial-messages [--model M] [--resume SID]
 * Le prompt arrive sur stdin. Chaque ligne de stdout est un objet JSON (system/assistant/user/stream_event/result).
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
  };

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
    args.push("--permission-mode", process.env.YUME_CLAUDE_PERMISSION_MODE ?? "acceptEdits");
    if (ctx.model) args.push("--model", ctx.model);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);
    if (promptInArgs) args.push(ctx.prompt);
    return { args, stdin: ctx.prompt };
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
            out.push({ type: "tool.start", toolId: String(b.id), name: String(b.name), title: describeTool(String(b.name), b.input), input: b.input });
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

function truncate(s: string, max = 4000) {
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} caractères de plus)` : s;
}
