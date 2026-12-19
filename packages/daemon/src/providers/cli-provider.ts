import type { ProviderAvailability, ProviderCapabilities } from "@yume/protocol";
import { runAcpTurn } from "./acp.ts";
import { captureHelp, readVersion, resolveCommand, runProcess, type ProcessMode } from "./process.ts";
import type { ProviderAdapter, ProviderDescriptor, ProviderEvent, TurnContext } from "./types.ts";

export interface Invocation {
  args: string[];
  /**
   * Contenu envoyé sur stdin (mode pipe). Si `promptArg` est défini, il remplace stdin en mode pty
   * (un pseudo-terminal ne permet pas de fermer stdin proprement).
   */
  stdin?: string;
  /** Argument(s) à ajouter en mode pty à la place de stdin. */
  promptArgs?: string[];
  /** Argument ajouté en mode pipe pour dire au CLI de lire stdin (ex. « - » pour Codex). */
  stdinMarker?: string;
  env?: NodeJS.ProcessEnv;
}

/** Transforme les lignes JSON d'un CLI en ProviderEvents. Un parseur par tour. */
export interface LineParser {
  push(line: string): ProviderEvent[];
  /** Appelé à la fin du processus : derniers événements éventuels. */
  end?(): ProviderEvent[];
}

/** Prise en charge d'ACP (Agent Client Protocol) par un CLI, détectée à l'exécution. */
export interface AcpSupport {
  /** Lit l'aide du CLI et renvoie les arguments qui lancent son serveur ACP (ex. ["acp"]), ou null. */
  detectArgs(help: string): string[] | null;
  /** Capacités en mode ACP (MCP par session, approbations interactives, images). */
  capabilities: ProviderCapabilities;
  loginHint: string;
  acceptsHttpMcp?: boolean;
  preferResume?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Protocole riche autre qu'ACP (ex. `codex app-server`) : remplace le client ACP générique. */
  run?: (ctx: TurnContext, launch: { command: string; args: string[]; env?: NodeJS.ProcessEnv }) => Promise<void>;
}

/** `YUME_NO_ACP=1` désactive ACP partout ; `YUME_NO_ACP=cursor,gemini` pour certains agents seulement. */
function acpDisabled(id: string) {
  const value = process.env.YUME_NO_ACP?.trim();
  if (!value) return false;
  return value === "1" || value === "true" || value.split(",").map((s) => s.trim()).includes(id);
}

export const CLIENT_VERSION = "0.2.0";

/**
 * Base commune des providers pilotant un CLI en mode « headless JSON ».
 * Ajouter un nouvel agent = décrire ses arguments + écrire son parseur.
 * Si le CLI parle ACP (`acp`), Yume l'utilise de préférence : MCP par session, approbations interactives, images.
 */
export abstract class CliProvider implements ProviderAdapter {
  abstract readonly descriptor: ProviderDescriptor & { command: string };

  constructor(protected readonly processMode: ProcessMode) {}

  protected abstract buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation | Promise<Invocation>;
  protected abstract createParser(ctx: TurnContext): LineParser;

  /** Arguments de la commande de version (certains CLI n'ont pas `--version`). */
  protected versionArgs = ["--version"];

  /** Prise en charge ACP éventuelle (Antigravity, Gemini CLI, Cursor). */
  protected readonly acp: AcpSupport | null = null;
  /** Arguments ACP détectés : undefined tant que l'aide du CLI n'a pas été lue, null si pas d'ACP. */
  private acpArgs: string[] | null | undefined;
  private headlessCapabilities: ProviderCapabilities | null = null;

  /** Protocole utilisé pour les tours : « acp » ou « headless ». */
  get protocol(): "acp" | "headless" {
    return this.acpArgs ? "acp" : "headless";
  }

  async detect(): Promise<ProviderAvailability> {
    const path = resolveCommand(this.descriptor.command);
    if (!path) {
      return {
        state: "missing",
        reason: `« ${this.descriptor.command} » introuvable dans le PATH du daemon`,
        installHint: this.descriptor.installHint,
      };
    }
    const [version] = await Promise.all([readVersion(path, this.versionArgs), this.probeAcp(path)]);
    return version ? { state: "ready", version } : { state: "ready" };
  }

  /** Lit l'aide du CLI pour savoir s'il parle ACP, et ajuste les capacités affichées. */
  private async probeAcp(path: string | null = resolveCommand(this.descriptor.command)) {
    if (!this.acp) return;
    this.headlessCapabilities ??= { ...this.descriptor.capabilities };
    let args: string[] | null = null;
    if (path && !acpDisabled(this.descriptor.id)) {
      const help = await captureHelp(path);
      args = help ? this.acp.detectArgs(help) : null;
    }
    this.acpArgs = args;
    this.descriptor.capabilities = args ? { ...this.acp.capabilities } : { ...this.headlessCapabilities };
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    if (this.acp && this.acpArgs === undefined) await this.probeAcp();
    if (this.acp && this.acpArgs) {
      const path = resolveCommand(this.descriptor.command) ?? this.descriptor.command;
      const launch = { command: path, args: this.acpArgs, env: this.acp.env };
      if (this.acp.run) return this.acp.run(ctx, launch);
      await runAcpTurn(ctx, {
        launch,
        acceptsHttpMcp: this.acp.acceptsHttpMcp,
        preferResume: this.acp.preferResume,
        loginHint: this.acp.loginHint,
        clientVersion: CLIENT_VERSION,
      });
      return;
    }
    await this.runHeadless(ctx);
  }

  private async runHeadless(ctx: TurnContext): Promise<void> {
    const promptInArgs = this.processMode === "pty";
    const inv = await this.buildInvocation(ctx, promptInArgs);
    const parser = this.createParser(ctx);
    let sawError: string | null = null;

    const dispatch = (events: ProviderEvent[]) => {
      for (const e of events) {
        if (e.type === "error") sawError = e.message;
        ctx.emit(e);
      }
    };

    const args =
      promptInArgs && inv.promptArgs
        ? [...inv.args, ...inv.promptArgs]
        : inv.stdinMarker
          ? [...inv.args, inv.stdinMarker]
          : inv.args;
    const result = await runProcess(this.processMode, {
      command: this.descriptor.command,
      args,
      cwd: ctx.cwd,
      env: inv.env,
      stdin: promptInArgs && inv.promptArgs ? undefined : inv.stdin,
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

export function truncate(s: string, max = 6000) {
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} caractères de plus)` : s;
}

/** Convertit les serveurs MCP de Yume au format `mcpServers` commun (Claude Code, Gemini, Cursor). */
export function mcpServersJson(ctx: TurnContext, opts: { httpType?: string; includeYume?: boolean } = {}) {
  const out: Record<string, unknown> = {};
  for (const s of ctx.mcpServers) {
    const key = s.name.replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
    out[key] =
      s.transport.type === "stdio"
        ? { command: s.transport.command, args: s.transport.args ?? [], env: s.transport.env ?? {}, ...(s.transport.cwd ? { cwd: s.transport.cwd } : {}) }
        : { type: opts.httpType ?? "http", url: s.transport.url, headers: s.transport.headers ?? {} };
  }
  if (opts.includeYume && ctx.yumeMcp) {
    out.yume = { type: opts.httpType ?? "http", url: ctx.yumeMcp.url, headers: ctx.yumeMcp.headers };
  }
  return out;
}
