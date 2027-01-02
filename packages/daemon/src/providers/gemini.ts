import { imageResult } from "./images.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import type { ModelOption } from "@yume/protocol";
import { prettyModelId } from "./models.ts";
import { CliProvider, mcpServersJson, safeJson, type Invocation, type LineParser, type AcpSupport } from "./cli-provider.ts";
import { classifyTool } from "./tools.ts";
import { readTokens } from "./tokens.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

const APPROVAL: Record<TurnContext["mode"], string> = {
  // In headless mode, "default" denies unsafe tools (no prompt): read and search only.
  "approval-required": "default",
  "auto-accept-edits": "auto_edit",
  "full-access": "yolo",
};

/** Gemini CLI "system" settings file (global settings, taking precedence over the user's). */
function defaultSystemSettingsPath() {
  if (process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH) return process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH;
  if (platform() === "darwin") return "/Library/Application Support/GeminiCli/settings.json";
  if (platform() === "win32") return "C:\\ProgramData\\gemini-cli\\settings.json";
  return "/etc/gemini-cli/settings.json";
}

/**
 * Gemini CLI in headless mode:
 *   gemini --output-format stream-json --approval-mode auto_edit [-m M] [--resume UUID]   (prompt on stdin)
 * Output: init, message (delta), tool_use, tool_result, error, result.
 *
 * MCP: Yume writes a turn-specific settings file (existing system settings + `mcpServers`)
 * and points GEMINI_CLI_SYSTEM_SETTINGS_PATH at it. The user's settings are left untouched.
 * Images and files: referenced with the `@path` syntax, which Gemini reads itself.
 */
export class GeminiProvider extends CliProvider {
  /** Preferred protocol: ACP (`gemini --acp`, formerly `--experimental-acp`). */
  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/--acp\b/.test(help) ? ["--acp"] : /--experimental-acp\b/.test(help) ? ["--experimental-acp"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "Gemini CLI is not signed in: run `gemini` once on the computer that runs Yume.",
  };

  readonly descriptor = {
    id: "gemini",
    label: "Gemini CLI",
    command: process.env.YUME_GEMINI_BIN ?? "gemini",
    // The real list comes from the CLI (ACP session) and is cached by the daemon; no fixed names that age.
    models: [{ id: "", label: "Default model" }] as ModelOption[],
    defaultModel: null,
    capabilities: { resume: true, mcp: true, interactiveApproval: false, images: true },
    installHint: "npm install -g @google/gemini-cli",
  };

  /** Adds the model the user configured (~/.gemini/settings.json) if it is not already listed. */
  async listModels(): Promise<ModelOption[]> {
    const models = [...this.descriptor.models];
    try {
      const settings = JSON.parse(readFileSync(join(homedir(), ".gemini", "settings.json"), "utf8")) as { model?: { name?: string } | string };
      const configured = typeof settings.model === "string" ? settings.model : settings.model?.name;
      if (typeof configured === "string" && configured) {
        models[0] = { ...models[0]!, resolved: configured, hint: prettyModelId(configured) };
        models.push({ id: configured, label: prettyModelId(configured), hint: "settings.json" });
      }
    } catch {
      // no user settings
    }
    return models;
  }

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["--output-format", "stream-json", "--approval-mode", APPROVAL[ctx.mode]];
    if (ctx.model) args.push("-m", ctx.model);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);

    const env: NodeJS.ProcessEnv = {};
    // Gemini: `url` + `type: "http"` for Streamable HTTP (mcpServersJson's default format).
    const servers = mcpServersJson(ctx, { includeYume: true });
    if (Object.keys(servers).length) {
      let base: Record<string, unknown> = {};
      const current = defaultSystemSettingsPath();
      try {
        if (existsSync(current)) base = JSON.parse(readFileSync(current, "utf8")) as Record<string, unknown>;
      } catch {
        // unreadable system settings: start from scratch
      }
      const file = join(ctx.scratchDir, "gemini-settings.json");
      const mcpServers = { ...((base.mcpServers as Record<string, unknown>) ?? {}), ...servers };
      writeFileSync(file, JSON.stringify({ ...base, mcpServers }, null, 2), { mode: 0o600 });
      env.GEMINI_CLI_SYSTEM_SETTINGS_PATH = file;
    }

    const refs = ctx.attachments.map((a) => "@" + a.path.replace(/([\s\\])/g, "\\$1"));
    let text = promptWithAttachments(ctx.prompt, ctx.attachments, () => true);
    if (refs.length) text += `\n\n${refs.join(" ")}`;
    return promptInArgs ? { args: [...args, "-p", text], env } : { args, stdin: text, env };
  }

  protected createParser(): LineParser {
    return new GeminiStreamParser();
  }
}

export class GeminiStreamParser implements LineParser {
  private openTools = new Set<string>();

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.type) {
      case "init":
        if (typeof obj.session_id === "string") {
          out.push({ type: "session", sessionId: obj.session_id, model: typeof obj.model === "string" ? obj.model : undefined });
        }
        break;
      case "message":
        if (obj.role === "assistant" && typeof obj.content === "string" && obj.content) {
          out.push(obj.delta ? { type: "text.delta", text: obj.content } : { type: "text", text: obj.content });
        }
        break;
      case "tool_use": {
        const toolId = String(obj.tool_id);
        const name = String(obj.tool_name);
        this.openTools.add(toolId);
        out.push({ type: "tool.start", toolId, name, input: obj.parameters, ...classifyTool(name, obj.parameters) });
        break;
      }
      case "tool_result": {
        const toolId = String(obj.tool_id);
        this.openTools.delete(toolId);
        const err = obj.error as { message?: string } | undefined;
        const images = imageResult(obj.output);
        const output = images?.output ?? (typeof obj.output === "string" ? obj.output : err?.message);
        out.push({ type: "tool.end", toolId, imageSources: images?.imageSources, output, isError: obj.status === "error", unconfirmed: ["declined", "rejected", "skipped"].includes(String(obj.status)) || undefined });
        break;
      }
      case "error":
        if (obj.severity === "error") out.push({ type: "error", message: `Gemini CLI: ${String(obj.message)}` });
        else out.push({ type: "raw", data: `[gemini] ${String(obj.message)}\n` });
        break;
      case "result": {
        const stats = (obj.stats ?? {}) as Record<string, number>;
        out.push({
          type: "usage",
          usage: { ...readTokens(stats), durationMs: stats.duration_ms },
        });
        if (obj.status === "error") {
          const err = obj.error as { message?: string } | undefined;
          out.push({ type: "error", message: `Gemini CLI: ${err?.message ?? "turn failed"}` });
        }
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
