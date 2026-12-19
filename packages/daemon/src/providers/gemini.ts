import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import type { ModelOption } from "@yume/protocol";
import { CliProvider, mcpServersJson, safeJson, truncate, type Invocation, type LineParser, type AcpSupport } from "./cli-provider.ts";
import { classifyTool } from "./tools.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

const APPROVAL: Record<TurnContext["mode"], string> = {
  // En headless, « default » refuse les outils non sûrs (pas d'invite) : lecture et recherche seulement.
  "approval-required": "default",
  "auto-accept-edits": "auto_edit",
  "full-access": "yolo",
};

/** Fichier de réglages « système » de Gemini CLI (réglages globaux, prioritaires sur ceux de l'utilisateur). */
function defaultSystemSettingsPath() {
  if (process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH) return process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH;
  if (platform() === "darwin") return "/Library/Application Support/GeminiCli/settings.json";
  if (platform() === "win32") return "C:\\ProgramData\\gemini-cli\\settings.json";
  return "/etc/gemini-cli/settings.json";
}

/**
 * Gemini CLI en mode headless :
 *   gemini --output-format stream-json --approval-mode auto_edit [-m M] [--resume UUID]   (prompt sur stdin)
 * Sortie : init, message (delta), tool_use, tool_result, error, result.
 *
 * MCP : Yume écrit un fichier de réglages propre au tour (réglages système existants + `mcpServers`)
 * et le désigne via GEMINI_CLI_SYSTEM_SETTINGS_PATH. Les réglages de l'utilisateur ne sont pas touchés.
 * Images et fichiers : référencés avec la syntaxe `@chemin`, que Gemini lit lui-même.
 */
export class GeminiProvider extends CliProvider {
  /** Protocole préféré : ACP (`gemini --acp`, anciennement `--experimental-acp`). */
  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/--acp\b/.test(help) ? ["--acp"] : /--experimental-acp\b/.test(help) ? ["--experimental-acp"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "Gemini CLI n'est pas connecté : lance « gemini » une fois sur la machine du daemon pour t'identifier.",
  };

  readonly descriptor = {
    id: "gemini",
    label: "Gemini CLI",
    command: process.env.YUME_GEMINI_BIN ?? "gemini",
    models: [
      { id: "", label: "Modèle par défaut", hint: "Choix automatique de Gemini CLI" },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Raisonnement" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Rapide" },
    ] as ModelOption[],
    defaultModel: null,
    capabilities: { resume: true, mcp: true, interactiveApproval: false, images: true },
    installHint: "npm install -g @google/gemini-cli",
  };

  /** Ajoute le modèle configuré par l'utilisateur (~/.gemini/settings.json) s'il n'est pas déjà listé. */
  async listModels(): Promise<ModelOption[]> {
    const models = [...this.descriptor.models];
    try {
      const settings = JSON.parse(readFileSync(join(homedir(), ".gemini", "settings.json"), "utf8")) as { model?: { name?: string } | string };
      const configured = typeof settings.model === "string" ? settings.model : settings.model?.name;
      if (configured && !models.some((m) => m.id === configured)) models.splice(1, 0, { id: configured, label: configured, hint: "settings.json" });
    } catch {
      // pas de réglages utilisateur
    }
    return models;
  }

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["--output-format", "stream-json", "--approval-mode", APPROVAL[ctx.mode]];
    if (ctx.model) args.push("-m", ctx.model);
    if (ctx.sessionId) args.push("--resume", ctx.sessionId);

    const env: NodeJS.ProcessEnv = {};
    // Gemini : `url` + `type: "http"` pour le Streamable HTTP (format par défaut de mcpServersJson).
    const servers = mcpServersJson(ctx, { includeYume: true });
    if (Object.keys(servers).length) {
      let base: Record<string, unknown> = {};
      const current = defaultSystemSettingsPath();
      try {
        if (existsSync(current)) base = JSON.parse(readFileSync(current, "utf8")) as Record<string, unknown>;
      } catch {
        // réglages système illisibles : on repart de zéro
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
        const output = typeof obj.output === "string" ? obj.output : err?.message;
        out.push({ type: "tool.end", toolId, output: output ? truncate(output) : undefined, isError: obj.status === "error" });
        break;
      }
      case "error":
        if (obj.severity === "error") out.push({ type: "error", message: `Gemini CLI : ${String(obj.message)}` });
        else out.push({ type: "raw", data: `[gemini] ${String(obj.message)}\n` });
        break;
      case "result": {
        const stats = (obj.stats ?? {}) as Record<string, number>;
        out.push({
          type: "usage",
          usage: { inputTokens: stats.input_tokens, outputTokens: stats.output_tokens, durationMs: stats.duration_ms },
        });
        if (obj.status === "error") {
          const err = obj.error as { message?: string } | undefined;
          out.push({ type: "error", message: `Gemini CLI : ${err?.message ?? "échec du tour"}` });
        }
        break;
      }
    }
    return out;
  }

  end(): ProviderEvent[] {
    const out: ProviderEvent[] = [...this.openTools].map((toolId) => ({ type: "tool.end" as const, toolId, isError: true, output: "Interrompu" }));
    this.openTools.clear();
    return out;
  }
}
