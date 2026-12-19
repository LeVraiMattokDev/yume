import type { ProviderAvailability } from "@yume/protocol";
import { readVersion, resolveCommand, runProcess, type ProcessMode } from "./process.ts";
import type { ProviderAdapter, ProviderDescriptor, ProviderEvent, TurnContext } from "./types.ts";

export interface Invocation {
  args: string[];
  /** Prompt envoyé sur stdin (mode pipe). En mode pty il est ajouté aux arguments. */
  stdin?: string;
  env?: NodeJS.ProcessEnv;
}

/** Transforme les lignes JSON d'un CLI en ProviderEvents. Un parseur par tour. */
export interface LineParser {
  push(line: string): ProviderEvent[];
  /** Appelé à la fin du processus : derniers événements éventuels. */
  end?(): ProviderEvent[];
}

/**
 * Base commune des providers pilotant un CLI en mode « headless JSON ».
 * Ajouter un nouvel agent = décrire ses arguments + écrire son parseur.
 */
export abstract class CliProvider implements ProviderAdapter {
  abstract readonly descriptor: ProviderDescriptor & { command: string };

  constructor(protected readonly processMode: ProcessMode) {}

  protected abstract buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation;
  protected abstract createParser(): LineParser;

  async detect(): Promise<ProviderAvailability> {
    const path = resolveCommand(this.descriptor.command);
    if (!path) return { state: "missing", reason: `« ${this.descriptor.command} » introuvable dans le PATH du daemon` };
    const version = await readVersion(path);
    return version ? { state: "ready", version } : { state: "ready" };
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    const promptInArgs = this.processMode === "pty";
    const inv = this.buildInvocation(ctx, promptInArgs);
    const parser = this.createParser();
    let sawError: string | null = null;

    const dispatch = (events: ProviderEvent[]) => {
      for (const e of events) {
        if (e.type === "error") sawError = e.message;
        ctx.emit(e);
      }
    };

    const result = await runProcess(this.processMode, {
      command: this.descriptor.command,
      args: inv.args,
      cwd: ctx.cwd,
      env: inv.env,
      stdin: promptInArgs ? undefined : inv.stdin,
      signal: ctx.signal,
      onLine: (line) => {
        if (!line.trim()) return;
        if (!line.trimStart().startsWith("{")) {
          ctx.emit({ type: "raw", data: line + "\n" });
          return;
        }
        try {
          dispatch(parser.push(line));
        } catch (err) {
          ctx.emit({ type: "raw", data: `[parse] ${String(err)}: ${line}\n` });
        }
      },
      onRaw: this.processMode === "pipe" ? (data) => ctx.emit({ type: "raw", data }) : undefined,
    });
    if (parser.end) dispatch(parser.end());

    if (result.aborted) return;
    if (result.exitCode !== 0) {
      const detail = sawError ?? (result.stderrTail.trim().split("\n").slice(-3).join("\n") || `code ${result.exitCode}`);
      throw new Error(`${this.descriptor.label} s'est arrêté : ${detail}`);
    }
    if (sawError) throw new Error(sawError);
  }
}

/** Résumé court et lisible d'un appel d'outil, pour l'UI. */
export function describeTool(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : undefined);
  const short = (s: string | undefined, n = 72) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s);
  const file = str("file_path") ?? str("path") ?? str("notebook_path");
  switch (name) {
    case "Read":
      return `Lecture · ${short(file) ?? "fichier"}`;
    case "Write":
      return `Écriture · ${short(file) ?? "fichier"}`;
    case "Edit":
    case "MultiEdit":
      return `Modification · ${short(file) ?? "fichier"}`;
    case "Bash":
      return `Commande · ${short(str("command")) ?? ""}`;
    case "Grep":
      return `Recherche · ${short(str("pattern")) ?? ""}`;
    case "Glob":
      return `Fichiers · ${short(str("pattern")) ?? ""}`;
    case "WebFetch":
      return `Web · ${short(str("url")) ?? ""}`;
    case "WebSearch":
      return `Recherche web · ${short(str("query")) ?? ""}`;
    case "TodoWrite":
      return "Plan de travail";
    case "Task":
    case "Agent":
      return `Sous-agent · ${short(str("description")) ?? ""}`;
    default:
      return name.startsWith("mcp__") ? `MCP · ${name.split("__").slice(1).join(" · ")}` : name;
  }
}

export function safeJson(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}
