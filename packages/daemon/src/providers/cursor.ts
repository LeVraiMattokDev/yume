import { imageResult } from "./images.ts";
import type { ModelOption, ProviderAvailability } from "@yume/protocol";
import { CliProvider, contentToText, safeJson, type AcpSupport, type Invocation, type LineParser } from "./cli-provider.ts";
import { captureOutput, resolveCommand } from "./process.ts";
import { classifyTool } from "./tools.ts";
import { readTokens } from "./tokens.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

/** Legacy name first (`cursor-agent`), then the current name (`agent`). */
const CANDIDATES = process.env.YUME_CURSOR_BIN ? [process.env.YUME_CURSOR_BIN] : ["cursor-agent", "agent"];

/**
 * Cursor Agent.
 *
 * Preferred protocol: ACP (`cursor-agent acp` / `agent acp`): per-session MCP, interactive approvals.
 * Fallback when the `acp` command does not exist, headless mode:
 *   cursor-agent -p --output-format stream-json --stream-partial-output --trust
 *                [--model M] [--resume CHAT] [--force | --mode plan] "<prompt>"
 * Output: system/init, assistant (deltas), tool_call started/completed, result.
 *
 * MCP: Cursor reads `.cursor/mcp.json` (project) then `~/.cursor/mcp.json`; no option allows
 * providing one per session. Yume rewrites neither the project nor the global configuration.
 */
export class CursorProvider extends CliProvider {
  readonly descriptor = {
    id: "cursor",
    label: "Cursor Agent",
    command: CANDIDATES[0]!,
    models: [{ id: "", label: "Default model", hint: "Cursor setting" }] as ModelOption[],
    defaultModel: null,
    capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false },
    installHint: process.platform === "win32" ? "irm 'https://cursor.com/install?win32=true' | iex" : "curl https://cursor.com/install -fsS | bash",
  };

  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/^\s+acp\b/m.test(help) ? ["acp"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "Cursor Agent is not signed in: run `cursor-agent login` on the computer that runs Yume.",
  };

  private modelsCache: { at: number; models: ModelOption[] } | null = null;

  override async detect(): Promise<ProviderAvailability> {
    const found = CANDIDATES.find((c) => resolveCommand(c, process.env, true));
    if (found) this.descriptor.command = found;
    return super.detect();
  }

  async listModels(): Promise<ModelOption[]> {
    if (this.modelsCache && Date.now() - this.modelsCache.at < 10 * 60_000) return this.modelsCache.models;
    const path = resolveCommand(this.descriptor.command);
    const out = path ? await captureOutput(path, ["--list-models"], 15_000) : null;
    const models = out ? parseCursorModels(out) : [];
    if (!models.length) return this.descriptor.models;
    // "Default model" first: what Cursor runs when none is picked.
    const result = [...this.descriptor.models, ...models];
    this.modelsCache = { at: Date.now(), models: result };
    return result;
  }

  protected override readonly promptAlwaysInArgs = true;

  protected buildInvocation(ctx: TurnContext): Invocation {
    const args = ["-p", "--output-format", "stream-json", "--stream-partial-output", "--trust"];
    if (ctx.mode === "full-access") args.push("--force", "--approve-mcps");
    else if (ctx.mode === "approval-required") args.push("--mode", "plan");
    if (ctx.model) args.push("--model", ctx.model);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);
    // Cursor only reads the prompt as a positional argument.
    return { args: [...args, promptWithAttachments(ctx.prompt, ctx.attachments)] };
  }

  protected createParser(): LineParser {
    return new CursorStreamParser();
  }
}

/** `--list-models` output: one line per model, "id - Label" ("(current)" markers ignored). */
export function parseCursorModels(out: string): ModelOption[] {
  const models: ModelOption[] = [];
  for (const raw of out.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/)) {
    const line = raw.replace(/^[\s*•-]+/, "").trim();
    const m = /^([a-z0-9][\w.:/-]*)(?:\s+[-\u2013\u2014]\s+(.+?))?(?:\s+\((?:current|default)\))?$/i.exec(line);
    if (!m || /^(available|models?|tip|loading)$/i.test(m[1]!)) continue;
    if (!m[2] && !/[\d-]/.test(m[1]!)) continue;
    models.push({ id: m[1]!, label: (m[2] ?? m[1]!).replace(/\s+\((?:current|default)\)$/i, "") });
  }
  return models;
}

/** Errors from the CLI before it sends a prompt. */
export function cursorAuthRequired(message: string): boolean {
  return /^(?:(?:error|fatal):\s*)?(?:authentication (?:is )?required|not (?:logged|signed) in|please (?:log|sign) in|no api key (?:provided|found))\b/i.test(message.trim());
}

type ToolCallPayload = Record<string, { args?: Record<string, unknown>; result?: { success?: unknown; error?: unknown; rejected?: unknown } }>;

export class CursorStreamParser implements LineParser {
  private openTools = new Set<string>();
  private submitted = false;

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.type) {
      case "system":
        if (obj.subtype === "init" && typeof obj.session_id === "string") {
          out.push({ type: "session", sessionId: obj.session_id, model: typeof obj.model === "string" ? obj.model : undefined });
        }
        break;
      case "thinking":
        if (obj.subtype === "delta" && typeof obj.text === "string" && obj.text) out.push({ type: "reasoning.delta", text: obj.text });
        break;
      case "assistant": {
        if (!this.submitted) {
          this.submitted = true;
          out.push({ type: "submitted" });
        }
        // Only deltas (timestamp_ms present, model_call_id absent) carry new text.
        if (!("timestamp_ms" in obj) || "model_call_id" in obj) break;
        const text = contentToText((obj.message as { content?: unknown } | undefined)?.content);
        if (text) out.push({ type: "text.delta", text });
        break;
      }
      case "tool_call": {
        const toolId = String(obj.call_id ?? "");
        const payload = (obj.tool_call ?? {}) as ToolCallPayload;
        const [kind, call] = Object.entries(payload)[0] ?? ["tool", {}];
        const isMcp = kind === "mcpToolCall";
        const args = call?.args ?? {};
        const name = isMcp ? `mcp__${String(args.providerIdentifier ?? args.serverName ?? "mcp")}__${String(args.toolName ?? args.name ?? "tool")}` : kind;
        const input = isMcp ? (args.args ?? args) : args;
        if (obj.subtype === "started") {
          this.openTools.add(toolId);
          out.push({ type: "tool.start", toolId, name, input, ...classifyTool(name, input) });
        } else if (obj.subtype === "completed") {
          this.openTools.delete(toolId);
          const result = call?.result ?? {};
          const failure = result.error ?? result.rejected;
          const value = failure ?? result.success;
          out.push({ type: "tool.end", toolId, ...(imageResult(value) ?? { output: value == null ? undefined : toolOutput(value) }), isError: failure != null, unconfirmed: result.rejected != null });
        }
        break;
      }
      case "result": {
        const failed = obj.is_error || obj.subtype === "error";
        const detail = typeof obj.result === "string" && obj.result ? obj.result : "turn failed";
        if (failed && cursorAuthRequired(detail)) return [{ type: "error", message: `Cursor Agent: ${detail}` }];
        out.push({
          type: "usage",
          usage: {
            ...readTokens(obj.usage),
            durationMs: typeof obj.duration_ms === "number" ? obj.duration_ms : undefined,
          },
        });
        if (failed) out.push({ type: "error", message: `Cursor Agent: ${detail}` });
        break;
      }
      case "error":
        out.push({ type: "error", message: `Cursor Agent: ${String(obj.message ?? obj.error ?? "error")}` });
        break;
    }
    return out;
  }

  end(): ProviderEvent[] {
    const out: ProviderEvent[] = [...this.openTools].map((toolId) => ({ type: "tool.end" as const, toolId, isError: true, output: "Interrupted", unconfirmed: true }));
    this.openTools.clear();
    return out;
  }
}

/** Readable summary of a Cursor tool result (content, shell output, error message…). */
function toolOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    for (const k of ["content", "stdout", "output", "message", "error"]) {
      if (typeof v[k] === "string" && v[k]) {
        const stderr = k === "stdout" && typeof v.stderr === "string" && v.stderr ? `\n${v.stderr}` : "";
        return (v[k] as string) + stderr;
      }
    }
  }
  return JSON.stringify(value, null, 2);
}
