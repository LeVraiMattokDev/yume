import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ModelOption } from "@yume/protocol";
import { CliProvider, safeJson, type Invocation, type LineParser } from "./cli-provider.ts";
import type { ProviderEvent, TurnContext } from "./types.ts";

/**
 * Codex CLI en mode headless :
 *   codex exec --json --skip-git-repo-check --sandbox workspace-write [-m M] -          (premier tour)
 *   codex exec resume <thread_id> --json --skip-git-repo-check [-m M] -                (tours suivants)
 * Le « - » final lit le prompt sur stdin. Sortie : JSONL (thread.started, item.*, turn.*).
 */
export class CodexProvider extends CliProvider {
  readonly descriptor = {
    id: "codex",
    label: "Codex",
    command: process.env.YUME_CODEX_BIN ?? "codex",
    models: [{ id: "", label: "Modèle par défaut", hint: "config.toml" }] as ModelOption[],
    defaultModel: null,
  };

  /** Liste des modèles lue dans le cache local de Codex, s'il existe. */
  async listModels(): Promise<ModelOption[]> {
    try {
      const codexHome = process.env.CODEX_HOME ?? join(homedir(), ".codex");
      const raw = JSON.parse(readFileSync(join(codexHome, "models_cache.json"), "utf8")) as {
        models?: { slug: string; display_name?: string; description?: string; visibility?: string }[];
      };
      const models = (raw.models ?? [])
        .filter((m) => m.visibility !== "hide")
        .map((m) => ({ id: m.slug, label: m.display_name ?? m.slug, hint: m.description }));
      return models.length ? models : this.descriptor.models;
    } catch {
      return this.descriptor.models;
    }
  }

  protected buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation {
    const prompt = promptInArgs ? ctx.prompt : "-";
    const model = ctx.model ? ["-m", ctx.model] : [];
    const args = ctx.sessionId
      ? ["exec", "resume", ctx.sessionId, "--json", "--skip-git-repo-check", ...model, prompt]
      : ["exec", "--json", "--skip-git-repo-check", "--sandbox", process.env.YUME_CODEX_SANDBOX ?? "workspace-write", ...model, prompt];
    return { args, stdin: ctx.prompt };
  }

  protected createParser(): LineParser {
    return new CodexJsonParser();
  }
}

type Item = Record<string, any> & { id?: string; type?: string };

export class CodexJsonParser implements LineParser {
  private started = new Set<string>();

  push(line: string): ProviderEvent[] {
    const obj = safeJson(line);
    if (!obj) return [];
    const out: ProviderEvent[] = [];

    switch (obj.type) {
      case "thread.started":
        if (typeof obj.thread_id === "string") out.push({ type: "session", sessionId: obj.thread_id });
        break;
      case "item.started":
      case "item.updated":
      case "item.completed": {
        const item = (obj.item ?? {}) as Item;
        out.push(...this.item(item, obj.type === "item.completed"));
        break;
      }
      case "turn.completed": {
        const u = (obj.usage ?? {}) as Record<string, number>;
        out.push({ type: "usage", usage: { inputTokens: u.input_tokens, outputTokens: u.output_tokens } });
        break;
      }
      case "turn.failed": {
        const err = obj.error as { message?: string } | undefined;
        out.push({ type: "error", message: err?.message ?? "Codex : échec du tour" });
        break;
      }
      case "error":
        out.push({ type: "error", message: typeof obj.message === "string" ? obj.message : "Codex : erreur" });
        break;
    }
    return out;
  }

  private item(item: Item, completed: boolean): ProviderEvent[] {
    const id = String(item.id ?? "");
    switch (item.type) {
      case "agent_message":
        return completed && typeof item.text === "string" ? [{ type: "text", text: item.text }] : [];
      case "reasoning":
        return completed && typeof item.text === "string" ? [{ type: "reasoning.delta", text: item.text + "\n" }] : [];
      case "command_execution":
        return this.tool(id, completed, "shell", `Commande · ${short(String(item.command ?? ""))}`, item, () => ({
          output: typeof item.aggregated_output === "string" ? item.aggregated_output.slice(-4000) : undefined,
          isError: item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0),
        }));
      case "file_change": {
        const changes = Array.isArray(item.changes) ? (item.changes as { path?: string; kind?: string }[]) : [];
        const title = `Modification · ${short(changes.map((c) => c.path).filter(Boolean).join(", ")) || "fichiers"}`;
        return this.tool(id, completed, "file_change", title, item, () => ({
          output: changes.map((c) => `${c.kind ?? "update"} ${c.path ?? ""}`).join("\n"),
          isError: item.status === "failed",
        }));
      }
      case "mcp_tool_call":
        return this.tool(id, completed, "mcp", `MCP · ${item.server ?? "?"} · ${item.tool ?? "?"}`, item, () => ({
          output: item.result ? JSON.stringify(item.result).slice(0, 4000) : item.error ? String(item.error?.message ?? item.error) : undefined,
          isError: item.status === "failed",
        }));
      case "web_search":
        return this.tool(id, completed, "web_search", `Recherche web · ${short(String(item.query ?? ""))}`, item, () => ({}));
      case "todo_list":
        return this.tool(id, completed, "todo_list", "Plan de travail", item, () => ({
          output: Array.isArray(item.items) ? item.items.map((t: any) => `${t.completed ? "✓" : "·"} ${t.text}`).join("\n") : undefined,
        }));
      case "error":
        return [{ type: "raw", data: `[codex] ${String(item.message ?? "")}\n` }];
      default:
        return [];
    }
  }

  private tool(
    id: string,
    completed: boolean,
    name: string,
    title: string,
    input: unknown,
    end: () => { output?: string; isError?: boolean },
  ): ProviderEvent[] {
    const out: ProviderEvent[] = [];
    if (!this.started.has(id)) {
      this.started.add(id);
      out.push({ type: "tool.start", toolId: id, name, title, input });
    }
    if (completed) out.push({ type: "tool.end", toolId: id, ...end() });
    return out;
  }
}

function short(s: string, n = 72) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
