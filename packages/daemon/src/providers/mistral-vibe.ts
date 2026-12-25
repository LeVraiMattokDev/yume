import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ProviderAvailability } from "@yume/protocol";
import { currentAcpModel, runAcpTurn } from "./acp.ts";
import { probeAcp, RpcFailure, type AcpConnection, type AcpLaunch, type AcpSession } from "./acp-agent.ts";
import { KeptAgents } from "./acp-kept.ts";
import { acpDisabled } from "./cli-provider.ts";
import { acpModels } from "./models.ts";
import { resolveCommand } from "./process.ts";
import type { ProviderAdapter, ProviderDescriptor, TurnContext } from "./types.ts";
import { accountQuota } from "./vibe-account.ts";
import { trustFolder } from "./vibe-trust.ts";
import { VERSION } from "../version.ts";

const ID = "mistral-vibe";
const LOGIN_COMMAND = "vibe --setup";
const LOGIN_HINT = "Run `vibe --setup` on the computer that runs Yume and sign in with your Mistral account using a browser or device code.";
const UPDATE_HINT = "Update Mistral Vibe to 3.2.9 or newer: `uv tool upgrade mistral-vibe`.";
const ACP_DISABLED = "Remove Mistral Vibe from YUME_NO_ACP to enable it.";
const CLIENT = { clientVersion: VERSION, clientMeta: { "auth-status-cli-oidc": true } };
/** It starts in 7 s, and in much more the first time or on a busy machine. */
const START_TIMEOUT_MS = 60_000;

/** Its loops only run while it is open, and Yume closes it soon after a turn. */
const LOOPS = ["cron"];
/** One tool, with another name on some Windows. A Baku goes without, as with Claude Code and Codex. */
const TERMINAL = ["bash", "git_bash", "powershell"];

/** The subscription uses ACP. Keep shell API credentials and overrides out of this child process. */
function launchVibe(command: string, confined = false): AcpLaunch {
  const off = [...disabledByUser(), ...LOOPS, ...(confined ? TERMINAL : [])];
  const env: NodeJS.ProcessEnv = { VIBE_DISABLED_TOOLS: JSON.stringify(off) };
  for (const name of Object.keys(process.env)) {
    if (["MISTRAL_API_KEY", "VIBE_AUTH_MECHANISM"].includes(name.toUpperCase())) env[name] = undefined;
  }
  return { command, args: [], env, savesOnClose: true };
}

/** This variable adds to the settings of Vibe, but there can only be one. */
function disabledByUser(): string[] {
  try {
    const names: unknown = JSON.parse(process.env.VIBE_DISABLED_TOOLS ?? "[]");
    return Array.isArray(names) ? names : [];
  } catch {
    return [];
  }
}

async function subscriptionReady(conn: AcpConnection): Promise<boolean> {
  const status = await conn.request("_auth/status", {}).catch((err: unknown) => {
    throw err instanceof RpcFailure ? new Error(UPDATE_HINT) : err;
  });
  if (status?.configError) throw new Error(`Mistral Vibe cannot use its settings (${status.configError}). Start \`vibe\` in a terminal to fix them.`);
  if (typeof status?.authenticated !== "boolean" || typeof status.authState !== "string") throw new Error(UPDATE_HINT);
  return status.authenticated && status.authState === "cli_oidc";
}

/** The command, or `vibe-acp` next to a `vibe` that is the only one on the PATH. */
function findVibe(command: string, fresh = false): string | null {
  const path = resolveCommand(command, process.env, fresh);
  if (path || process.env.YUME_VIBE_ACP_BIN) return path;
  const vibe = resolveCommand("vibe", process.env, fresh);
  return vibe ? resolveCommand(join(dirname(vibe), "vibe-acp"), process.env, fresh) : null;
}

/** Starts Vibe for one question about a session, which never gets a message. */
async function askVibe<T>(command: string, question: (conn: AcpConnection, session: AcpSession) => Promise<T>): Promise<T> {
  const path = findVibe(command);
  if (!path) throw new Error(`${command} not found`);
  return await probeAcp(launchVibe(path), CLIENT, { cwd: tmpdir(), timeoutMs: START_TIMEOUT_MS }, async (conn) => {
    if (!(await subscriptionReady(conn))) throw new Error(LOGIN_HINT);
    return await question(conn, await conn.request<AcpSession>("session/new", { cwd: tmpdir(), mcpServers: [] }));
  });
}

/** What is left of the subscription. */
export const readVibeQuota = (command: string) => askVibe(command, accountQuota);

export class MistralVibeProvider implements ProviderAdapter {
  readonly descriptor: ProviderDescriptor & { command: string } = {
    id: ID,
    label: "Mistral Vibe CLI",
    command: process.env.YUME_VIBE_ACP_BIN ?? "vibe-acp",
    models: [{ id: "", label: "Default model" }],
    defaultModel: null,
    capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true },
    installHint: "uv tool install --upgrade mistral-vibe",
  };
  /** Each check starts a whole agent. A turn asks for the sign-in again anyway. */
  readonly checkEveryMs = 10 * 60_000;
  /** It calls tools from programs of 60 s at most, all their calls included. */
  readonly toolSeconds = 40;
  private readonly kept = new KeptAgents();

  async detect(): Promise<ProviderAvailability> {
    if (acpDisabled(ID)) return { state: "unavailable", reason: ACP_DISABLED };
    const path = findVibe(this.descriptor.command, true);
    if (!path) {
      return {
        state: "missing",
        reason: "The daemon could not find `vibe-acp`. Install or update Mistral Vibe and add its binaries to PATH.",
        installHint: this.descriptor.installHint,
      };
    }
    try {
      return await probeAcp(launchVibe(path), CLIENT, { cwd: homedir(), timeoutMs: START_TIMEOUT_MS }, async (conn, about) => {
        const version = (about.agentInfo as { version?: unknown } | undefined)?.version;
        if (!(await subscriptionReady(conn))) return { state: "auth-required", loginCommand: LOGIN_COMMAND };
        return { state: "ready", ...(typeof version === "string" ? { version } : {}) };
      });
    } catch (err) {
      return { state: "unavailable", reason: (err as Error).message };
    }
  }

  askModels() {
    return askVibe(this.descriptor.command, async (_, session) => ({ models: acpModels(session), used: currentAcpModel(session) }));
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    if (acpDisabled(ID)) throw new Error(ACP_DISABLED);
    const path = findVibe(this.descriptor.command);
    if (!path) throw new Error("`vibe-acp` is missing. Install it with `uv tool install --upgrade mistral-vibe` on the computer that runs Yume.");
    await runAcpTurn(ctx, {
      ...CLIENT,
      launch: launchVibe(path, ctx.confined),
      preferResume: true,
      requireMode: true,
      kept: this.kept,
      loginHint: LOGIN_HINT,
      checkReady: async (conn) => {
        if (!(await subscriptionReady(conn))) throw new Error(LOGIN_HINT);
      },
      opened: (conn, session) => trustFolder(conn, session, ctx),
      answered: async (conn, session) => {
        const quota = await accountQuota(conn, session);
        // Its billing did not answer: the last limits stand.
        if (quota?.groups.length) ctx.emit({ type: "quota", quota });
      },
    });
  }

  release(threadId?: string): Promise<void> {
    return threadId ? this.kept.release(threadId) : this.kept.releaseAll();
  }
}
