import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ModelOption } from "@yume/protocol";
import { CLIENT_VERSION, CliProvider, safeJson, truncate, type AcpSupport, type Invocation, type LineParser } from "./cli-provider.ts";
import { runCodexAppServerTurn } from "./codex-app-server.ts";
import { promptWithAttachments, type ProviderEvent, type TurnContext } from "./types.ts";

const SANDBOX: Record<TurnContext["mode"], string> = {
  // Repli `codex exec` : pas d'accord possible en cours de tour, le mode « approbation » reste en lecture seule.
  "approval-required": "read-only",
  "auto-accept-edits": "workspace-write",
  "full-access": "danger-full-access",
};

/** Valeur TOML pour `-c clé=valeur`. */
const toml = (v: unknown): string =>
  typeof v === "string"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(toml).join(", ")}]`
      : v && typeof v === "object"
        ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)} = ${toml(x)}`).join(", ")} }`
        : String(v);

/** Serveurs MCP de Yume en surcharges de configuration Codex (`mcp_servers.<nom>`). */
export function codexMcpOverrides(ctx: TurnContext): string[] {
  const args: string[] = [];
  const add = (name: string, value: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(value)) if (v !== undefined) args.push("-c", `mcp_servers.${name}.${k}=${toml(v)}`);
  };
  for (const s of ctx.mcpServers) {
    const name = s.name.replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
    if (s.transport.type === "stdio") add(name, { command: s.transport.command, args: s.transport.args ?? [], env: s.transport.env });
    else add(name, { url: s.transport.url, http_headers: s.transport.headers });
  }
  if (ctx.yumeMcp) add("yume", { url: ctx.yumeMcp.url, http_headers: ctx.yumeMcp.headers });
  return args;
}

/**
 * Codex CLI. De préférence via `codex app-server` (JSON-RPC : approbations interactives, MCP par thread,
 * interruption propre) ; sinon, repli sur le mode headless :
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
    capabilities: { resume: true, mcp: true, interactiveApproval: false, images: true },
    installHint: "npm install -g @openai/codex",
  };

  protected override readonly acp: AcpSupport = {
    detectArgs: (help) => (/^\s+app-server\b/m.test(help) ? ["app-server"] : null),
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    loginHint: "codex login",
    run: (ctx, launch) => runCodexAppServerTurn(ctx, { launch, clientVersion: CLIENT_VERSION, sandbox: process.env.YUME_CODEX_SANDBOX }),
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

  protected buildInvocation(ctx: TurnContext): Invocation {
    const isImage = (a: { isImage: boolean }) => a.isImage;
    const text = promptWithAttachments(ctx.prompt, ctx.attachments, isImage);
    const sandbox = process.env.YUME_CODEX_SANDBOX ?? SANDBOX[ctx.mode];
    const common = [
      "--json",
      "--skip-git-repo-check",
      ...(ctx.model ? ["-m", ctx.model] : []),
      // `exec resume` n'accepte pas --sandbox : on passe par la configuration.
      "-c",
      `sandbox_mode=${toml(sandbox)}`,
      "-c",
      `approval_policy="never"`,
      ...codexMcpOverrides(ctx),
      ...ctx.attachments.filter(isImage).flatMap((a) => ["-i", a.path]),
    ];
    const head = ctx.sessionId ? ["exec", "resume", ctx.sessionId] : ["exec"];
    // « - » : le prompt est lu sur stdin (mode pipe) ; en pty il est passé en argument.
    return { args: [...head, ...common], stdin: text, promptArgs: [text], stdinMarker: "-" };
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
          output: typeof item.aggregated_output === "string" ? truncate(item.aggregated_output) : undefined,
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
      const category = CATEGORY[name] ?? "other";
      out.push({ type: "tool.start", toolId: id, name, title, category, input });
    }
    if (completed) out.push({ type: "tool.end", toolId: id, ...end() });
    return out;
  }
}

const CATEGORY: Record<string, import("@yume/protocol").ToolCategory> = {
  shell: "command",
  file_change: "edit",
  mcp: "mcp",
  web_search: "web",
  todo_list: "plan",
};

function short(s: string, n = 72) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
