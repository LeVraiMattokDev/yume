import type { ProviderAvailability, ProviderCapabilities } from "@yume/protocol";
import { runAcpTurn } from "./acp.ts";
import { captureHelp, readVersion, resolveCommand, runProcess, type ProcessMode } from "./process.ts";
import { withContext, type ProviderAdapter, type ProviderDescriptor, type ProviderEvent, type TurnContext } from "./types.ts";
import { VERSION } from "../version.ts";

export interface Invocation {
  args: string[];
  /**
   * Content sent on stdin (pipe mode). If `promptArg` is set, it replaces stdin in pty mode
   * (a pseudo-terminal cannot close stdin cleanly).
   */
  stdin?: string;
  /** Argument(s) added in pty mode instead of stdin. */
  promptArgs?: string[];
  /** Argument added in pipe mode to tell the CLI to read stdin (e.g. "-" for Codex). */
  stdinMarker?: string;
  env?: NodeJS.ProcessEnv;
}

/** Turns a CLI's JSON lines into ProviderEvents. One parser per turn. */
export interface LineParser {
  push(line: string): ProviderEvent[];
  /** Called when the process ends: any final events. */
  end?(): ProviderEvent[];
}

/** ACP (Agent Client Protocol) support by a CLI, detected at runtime. */
export interface AcpSupport {
  /** Reads the CLI's help and returns the arguments that start its ACP server (e.g. ["acp"]), or null. */
  detectArgs(help: string): string[] | null;
  /** Capabilities in ACP mode (per-session MCP, interactive approvals, images). */
  capabilities: ProviderCapabilities;
  loginHint: string;
  acceptsHttpMcp?: boolean;
  preferResume?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Rich protocol other than ACP (e.g. `codex app-server`): replaces the generic ACP client. */
  run?: (ctx: TurnContext, launch: { command: string; args: string[]; env?: NodeJS.ProcessEnv }) => Promise<void>;
}

/** `YUME_NO_ACP=1` disables ACP everywhere; `YUME_NO_ACP=cursor,gemini` for some agents only. */
export function acpDisabled(id: string) {
  const value = process.env.YUME_NO_ACP?.trim();
  if (!value) return false;
  return value === "1" || value === "true" || value.split(",").map((s) => s.trim()).includes(id);
}


/**
 * Shared base for providers driving a CLI in "headless JSON" mode.
 * Adding a new agent = describe its arguments + write its parser.
 * If the CLI speaks ACP (`acp`), Yume prefers it: per-session MCP, interactive approvals, images.
 */
export abstract class CliProvider implements ProviderAdapter {
  abstract readonly descriptor: ProviderDescriptor & { command: string };

  constructor(protected readonly processMode: ProcessMode) {}

  protected abstract buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation | Promise<Invocation>;
  protected abstract createParser(ctx: TurnContext): LineParser;

  /** Version command arguments (some CLIs have no `--version`). */
  protected versionArgs = ["--version"];

  /** `buildInvocation` puts `ctx.instructions` in the system prompt. */
  protected readonly carriesInstructions: boolean = false;
  /** The headless CLI only reads its prompt as an argument, whatever the process mode (Cursor). */
  protected readonly promptAlwaysInArgs: boolean = false;

  /** Optional ACP support (Antigravity, Gemini CLI, Cursor). */
  protected readonly acp: AcpSupport | null = null;
  /** Detected ACP arguments: undefined until the CLI's help has been read, null if no ACP. */
  private acpArgs: string[] | null | undefined;
  private headlessCapabilities: ProviderCapabilities | null = null;

  /** Protocol used for turns: "acp" or "headless". */
  get protocol(): "acp" | "headless" {
    return this.acpArgs ? "acp" : "headless";
  }

  async detect(): Promise<ProviderAvailability> {
    // Fresh lookup: a CLI installed while Yume runs is picked up at the next detection.
    const path = resolveCommand(this.descriptor.command, process.env, true);
    if (!path) {
      return {
        state: "missing",
        reason: `"${this.descriptor.command}" is not in the PATH of the computer that runs Yume`,
        installHint: this.descriptor.installHint,
      };
    }
    const [version] = await Promise.all([readVersion(path, this.versionArgs), this.probeAcp(path)]);
    return version ? { state: "ready", version } : { state: "ready" };
  }

  /** Reads the CLI's help to know whether it speaks ACP, and adjusts the displayed capabilities. */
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
        clientVersion: VERSION,
      });
      return;
    }
    await this.runHeadless(ctx);
  }

  private async runHeadless(ctx: TurnContext): Promise<void> {
    // Without its protocol, such a CLI keeps the user's own servers and never asks anything.
    if (ctx.confined && this.acp) throw new Error(`This version of ${this.descriptor.label} cannot drive a Baku: update it.`);
    const promptInArgs = this.processMode === "pty";
    // A headless session is never resumed silently: no session id means a new one.
    const prompt = withContext(ctx, !ctx.sessionId, promptInArgs || this.promptAlwaysInArgs, this.carriesInstructions);
    const inv = await this.buildInvocation({ ...ctx, prompt }, promptInArgs);
    const parser = this.createParser(ctx);
    let sawError: string | null = null;
    let submitted = false;

    const dispatch = (events: ProviderEvent[]) => {
      for (const e of events) {
        if (e.type === "error") sawError = e.message;
        // A tool call from the CLI shows that it processed the prompt.
        if (e.type === "tool.start" && !submitted) ctx.emit({ type: "submitted" });
        submitted ||= e.type === "submitted" || e.type === "tool.start";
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
      throw new Error(`${this.descriptor.label} stopped: ${detail}`);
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
  return s.length > max ? s.slice(0, max) + `\n… (${s.length - max} more characters)` : s;
}

/** Converts Yume's MCP servers to the common `mcpServers` format (Claude Code, Gemini, Cursor). */
export function mcpServersJson(ctx: TurnContext, opts: { httpType?: string; includeYume?: boolean; yumeTimeoutMs?: number } = {}) {
  const out: Record<string, unknown> = {};
  for (const s of ctx.mcpServers) {
    out[s.name] =
      s.transport.type === "stdio"
        ? { command: s.transport.command, args: s.transport.args ?? [], env: s.transport.env ?? {}, ...(s.transport.cwd ? { cwd: s.transport.cwd } : {}) }
        : { type: opts.httpType ?? "http", url: s.transport.url, headers: s.transport.headers ?? {} };
  }
  if (opts.includeYume && ctx.yumeMcp) {
    out.yume = {
      type: opts.httpType ?? "http",
      url: ctx.yumeMcp.url,
      headers: ctx.yumeMcp.headers,
      ...(opts.yumeTimeoutMs ? { timeout: opts.yumeTimeoutMs } : {}),
    };
  }
  return out;
}
