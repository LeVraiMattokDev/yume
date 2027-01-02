import { imageResult } from "./images.ts";
import type { ModelOption } from "@yume/protocol";
import { CliProvider, safeJson, type AcpSupport, type Invocation, type LineParser } from "./cli-provider.ts";
import { captureOutput, resolveCommand } from "./process.ts";
import { groupEffortVariants, withVersion } from "./models.ts";
import { classifyTool } from "./tools.ts";
import { readTokens } from "./tokens.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

/**
 * Antigravity CLI (`agy`).
 *
 * Preferred protocol: ACP (`agy acp`, like T3 Code). Sessions resumed via `session/resume`, MCP servers
 * (stdio and http, including Yume's) passed to each session, approvals via `session/request_permission`,
 * modes `default` / `accept-edits` / `auto`, model via `session/set_model`, inline images.
 * Thinking level: `agy models` lists one id per level ("gemini-4-neon-high"); Yume shows one model
 * with its levels as efforts, and sets the `thought_level` config option of the session.
 * Note: in `default` mode, agy does not ask about edits inside the working folder; it asks
 * for consent for commands and MCP tools.
 *
 * Fallback when `agy acp` does not exist, headless mode:
 *   agy --output-format stream-json --input-format stream-json --mode accept-edits [--model M]
 *       [--conversation ID] -p ""
 * The message arrives as NDJSON on stdin: {"event":"user","message":{"role":"user","content":"…"}}.
 * Output: {"event":"init"}, {"event":"step_update"} (text, tools), {"event":"result"}.
 *
 * MCP: agy only reads its global configuration (~/.gemini/config/mcp_config.json, `agy mcp add`);
 * `--settings` rejects `mcpServers`. So Yume injects nothing there and leaves that configuration alone.
 */
export class AntigravityProvider extends CliProvider {
  readonly descriptor = {
    id: "antigravity",
    label: "Antigravity",
    command: process.env.YUME_AGY_BIN ?? "agy",
    models: [{ id: "", label: "Default model", hint: "agy setting" }] as ModelOption[],
    defaultModel: null,
    capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false },
    installHint: process.platform === "win32" ? "irm https://antigravity.google/cli/install.ps1 | iex" : "curl -fsSL https://antigravity.google/cli/install.sh | bash",
  };

  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/^\s+acp\s/m.test(help) ? ["acp"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "Antigravity is not signed in: run `agy login` on the computer that runs Yume.",
    acceptsHttpMcp: true,
    preferResume: true,
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
  };

  private modelsCache: { at: number; models: ModelOption[] } | null = null;

  /** One entry per model, its thinking levels as efforts (also for the ids announced over ACP). */
  shapeModels(models: ModelOption[]): ModelOption[] {
    return groupEffortVariants(models);
  }

  /** `agy models`: one "id<TAB>label" line per model (after a header line). */
  async listModels(): Promise<ModelOption[]> {
    if (this.modelsCache && Date.now() - this.modelsCache.at < 10 * 60_000) return this.modelsCache.models;
    const path = resolveCommand(this.descriptor.command);
    const out = path ? await captureOutput(path, ["models"], 15_000) : null;
    const models = out ? parseAgyModels(out) : [];
    // "Default model" first: what agy runs when none is picked (its levels come from the session).
    const result = [...this.descriptor.models, ...models];
    if (models.length) this.modelsCache = { at: Date.now(), models: result };
    return result;
  }

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["--output-format", "stream-json"];
    switch (ctx.mode) {
      case "approval-required":
        // No approval channel in headless mode: agy plans without changing anything.
        args.push("--mode", "plan");
        break;
      case "auto-accept-edits":
        args.push("--mode", "accept-edits");
        break;
      case "full-access":
        args.push("--mode", "auto", "--dangerously-skip-permissions");
        break;
    }
    // Headless mode only knows the per-level ids.
    if (ctx.model) args.push("--model", ctx.effort ? `${ctx.model}-${ctx.effort}` : ctx.model);
    if (ctx.sessionId) args.push("--conversation", ctx.sessionId);

    const text = promptWithAttachments(ctx.prompt, ctx.attachments);
    if (promptInArgs) return { args: [...args, "-p", text] };
    const stdin = JSON.stringify({ event: "user", message: { role: "user", content: text } }) + "\n";
    // `-p` requires a value: the real prompt arrives on stdin.
    return { args: [...args, "--input-format", "stream-json", "-p", ""], stdin };
  }

  protected createParser(): LineParser {
    return new AgyStreamParser();
  }
}

export function parseAgyModels(out: string): ModelOption[] {
  const models: ModelOption[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [id, label] = line.split("\t");
    if (!id || label === undefined || /\s/.test(id.trim())) continue;
    models.push({ id: id.trim(), label: withVersion(id.trim(), label.trim() || id.trim()) });
  }
  return models;
}

interface AgyStep {
  duration_seconds?: number;
  usage?: unknown;
  conversation_id?: string;
  step_index?: number;
  state?: string;
  step_type?: string;
  text_delta?: string;
  thinking_delta?: string;
  tool_name?: string;
  tool_info?: { name?: string; parameters?: unknown };
  tool_output?: unknown;
  tool_result?: unknown;
  error_message?: string;
}

export class AgyStreamParser implements LineParser {
  private openTools = new Set<string>();
  private conversation = "";
  private responses = new Map<number, { seconds: number; tokens: number }>();

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.event) {
      case "init": {
        if (typeof obj.conversation_id === "string") {
          this.conversation = obj.conversation_id;
          out.push({ type: "session", sessionId: obj.conversation_id });
        }
        break;
      }
      case "step_update": {
        const step = (obj.step_update ?? {}) as AgyStep;
        if (step.step_type === "agent_response") {
          if (step.state === "DONE" && step.step_index != null && step.duration_seconds && step.duration_seconds > 0) {
            const tokens = readTokens(step.usage).outputTokens;
            if (tokens != null) this.responses.set(step.step_index, { seconds: step.duration_seconds, tokens });
          }
          if (step.thinking_delta) out.push({ type: "reasoning.delta", text: step.thinking_delta });
          if (step.text_delta) out.push({ type: "text.delta", text: step.text_delta });
        } else if (step.step_type === "tool") {
          const toolId = `${step.conversation_id ?? this.conversation}:${step.step_index ?? 0}`;
          const name = step.tool_info?.name ?? step.tool_name ?? "tool";
          if (!this.openTools.has(toolId)) {
            this.openTools.add(toolId);
            const input = step.tool_info?.parameters;
            out.push({ type: "tool.start", toolId, name, input, ...classifyTool(name, input) });
          }
          if (step.state === "DONE" || step.state === "ERROR" || step.state === "CANCELED") {
            this.openTools.delete(toolId);
            const raw = step.tool_output ?? step.tool_result;
            const images = imageResult(raw);
            const output = images?.output ?? (raw == null ? step.error_message : typeof raw === "string" ? raw : JSON.stringify(raw, null, 2));
            out.push({
              type: "tool.end",
              toolId,
              imageSources: images?.imageSources,
              output: output || undefined,
              unconfirmed: step.state === "CANCELED",
              isError: step.state !== "DONE" || Boolean(step.error_message),
            });
          }
        }
        break;
      }
      case "result": {
        const r = (obj.result ?? {}) as Record<string, any>;
        const usage = readTokens(r.usage);
        // Only use step timings if they cover the same output as the result.
        const steps = [...this.responses.values()];
        const covered = steps.reduce((sum, step) => sum + step.tokens, 0);
        const apiMs = covered && covered === usage.outputTokens ? Math.round(steps.reduce((sum, step) => sum + step.seconds, 0) * 1000) : undefined;
        out.push({
          type: "usage",
          usage: {
            ...usage,
            apiMs,
            durationMs: typeof r.duration_seconds === "number" ? Math.round(r.duration_seconds * 1000) : undefined,
          },
        });
        if (r.status && r.status !== "SUCCESS") {
          const msg = typeof r.error === "string" ? r.error : r.error?.message ?? r.error_message;
          out.push({ type: "error", message: msg ? `Antigravity: ${msg}` : `Antigravity: ${String(r.status)}` });
        }
        break;
      }
      case "error": {
        const e = obj.error as Record<string, any> | string | undefined;
        out.push({ type: "error", message: `Antigravity: ${typeof e === "string" ? e : e?.message ?? JSON.stringify(obj)}` });
        break;
      }
    }
    return out;
  }

  end(): ProviderEvent[] {
    const out: ProviderEvent[] = [...this.openTools].map((toolId) => ({ type: "tool.end" as const, toolId, isError: true, output: "Interrupted", unconfirmed: true }));
    this.openTools.clear();
    return out;
  }
}
