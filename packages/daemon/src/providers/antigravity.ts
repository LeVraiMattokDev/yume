import type { ModelOption } from "@yume/protocol";
import { CliProvider, safeJson, truncate, type AcpSupport, type Invocation, type LineParser } from "./cli-provider.ts";
import { captureOutput, resolveCommand } from "./process.ts";
import { classifyTool } from "./tools.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

/**
 * Antigravity CLI (`agy`).
 *
 * Protocole préféré : ACP (`agy acp`, comme T3 Code). Sessions reprises par `session/resume`, serveurs MCP
 * (stdio et http, dont celui de Yume) passés à chaque session, approbations via `session/request_permission`,
 * modes `default` / `accept-edits` / `auto`, modèle par `session/set_model`, images en ligne.
 * À noter : en mode `default`, agy n'interroge pas pour les éditions dans le dossier de travail ; il demande
 * l'accord pour les commandes et les outils MCP.
 *
 * Repli si `agy acp` n'existe pas, mode headless :
 *   agy --output-format stream-json --input-format stream-json --mode accept-edits [--model M]
 *       [--conversation ID] -p ""
 * Le message arrive en NDJSON sur stdin : {"event":"user","message":{"role":"user","content":"…"}}.
 * Sortie : {"event":"init"}, {"event":"step_update"} (texte, outils), {"event":"result"}.
 *
 * MCP : agy ne lit que sa configuration globale (~/.gemini/config/mcp_config.json, `agy mcp add`) ;
 * `--settings` refuse `mcpServers`. Yume n'y injecte donc rien et ne modifie pas cette configuration.
 */
export class AntigravityProvider extends CliProvider {
  readonly descriptor = {
    id: "antigravity",
    label: "Antigravity",
    command: process.env.YUME_AGY_BIN ?? "agy",
    models: [{ id: "", label: "Modèle par défaut", hint: "Réglage d'agy" }] as ModelOption[],
    defaultModel: null,
    capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false },
    installHint: "Installer Antigravity CLI puis lancer « agy install » (ajoute agy au PATH)",
  };

  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/^\s+acp\s/m.test(help) ? ["acp"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "Antigravity n'est pas connecté : lance « agy login » sur la machine du daemon.",
    acceptsHttpMcp: true,
    preferResume: true,
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
  };

  private modelsCache: { at: number; models: ModelOption[] } | null = null;

  /** `agy models` : une ligne « id<TAB>libellé » par modèle (après une ligne d'en-tête). */
  async listModels(): Promise<ModelOption[]> {
    if (this.modelsCache && Date.now() - this.modelsCache.at < 10 * 60_000) return this.modelsCache.models;
    const path = resolveCommand(this.descriptor.command);
    const out = path ? await captureOutput(path, ["models"], 15_000) : null;
    const models = out ? parseAgyModels(out) : [];
    const result = models.length ? models : this.descriptor.models;
    if (models.length) this.modelsCache = { at: Date.now(), models: result };
    return result;
  }

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const args = ["--output-format", "stream-json"];
    switch (ctx.mode) {
      case "approval-required":
        // Pas de canal d'approbation en mode headless : agy planifie sans rien modifier.
        args.push("--mode", "plan");
        break;
      case "auto-accept-edits":
        args.push("--mode", "accept-edits");
        break;
      case "full-access":
        args.push("--mode", "auto", "--dangerously-skip-permissions");
        break;
    }
    if (ctx.model) args.push("--model", ctx.model);
    if (ctx.sessionId) args.push("--conversation", ctx.sessionId);

    const text = promptWithAttachments(ctx.prompt, ctx.attachments);
    if (promptInArgs) return { args: [...args, "-p", text] };
    const stdin = JSON.stringify({ event: "user", message: { role: "user", content: text } }) + "\n";
    // `-p` exige une valeur : la vraie consigne arrive sur stdin.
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
    models.push({ id: id.trim(), label: label.trim() || id.trim() });
  }
  return models;
}

interface AgyStep {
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
          if (step.thinking_delta) out.push({ type: "reasoning.delta", text: step.thinking_delta });
          if (step.text_delta) out.push({ type: "text.delta", text: step.text_delta });
        } else if (step.step_type === "tool") {
          const toolId = `${step.conversation_id ?? this.conversation}:${step.step_index ?? 0}`;
          const name = step.tool_info?.name ?? step.tool_name ?? "outil";
          if (!this.openTools.has(toolId)) {
            this.openTools.add(toolId);
            const input = step.tool_info?.parameters;
            out.push({ type: "tool.start", toolId, name, input, ...classifyTool(name, input) });
          }
          if (step.state === "DONE" || step.state === "ERROR" || step.state === "CANCELED") {
            this.openTools.delete(toolId);
            const raw = step.tool_output ?? step.tool_result;
            const output = raw == null ? step.error_message : typeof raw === "string" ? raw : JSON.stringify(raw, null, 2);
            out.push({
              type: "tool.end",
              toolId,
              output: output ? truncate(output) : undefined,
              isError: step.state !== "DONE" || Boolean(step.error_message),
            });
          }
        }
        break;
      }
      case "result": {
        const r = (obj.result ?? {}) as Record<string, any>;
        const usage = (r.usage ?? {}) as Record<string, number>;
        out.push({
          type: "usage",
          usage: {
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            durationMs: typeof r.duration_seconds === "number" ? Math.round(r.duration_seconds * 1000) : undefined,
          },
        });
        if (r.status && r.status !== "SUCCESS") {
          const msg = typeof r.error === "string" ? r.error : r.error?.message ?? r.error_message;
          out.push({ type: "error", message: msg ? `Antigravity : ${msg}` : `Antigravity : ${String(r.status)}` });
        }
        break;
      }
      case "error": {
        const e = obj.error as Record<string, any> | string | undefined;
        out.push({ type: "error", message: `Antigravity : ${typeof e === "string" ? e : e?.message ?? JSON.stringify(obj)}` });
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
