import { execFile } from "node:child_process";
import type { PairingOffer } from "@yume/protocol";

/** What `tailscale serve status --json` says, as far as this file reads it. */
export interface ServeStatus {
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  /** `tailscale serve` without `--bg`, one configuration per running command. */
  Foreground?: Record<string, ServeStatus>;
}

export type ServedAddress = Pick<PairingOffer, "url" | "problem">;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function leadsTo(proxy: string | undefined, port: number): boolean {
  if (!proxy || !URL.canParse(proxy)) return false;
  const url = new URL(proxy);
  return url.protocol === "http:" && LOOPBACK.has(url.hostname) && Number(url.port || 80) === port;
}

/** The HTTPS address of the tailnet that serves the root of this daemon. A public one (Funnel) is never given. */
export function servedAddress(status: ServeStatus, port: number): ServedAddress {
  const configs = [status, ...Object.values(status.Foreground ?? {})];
  const found = configs.flatMap((config) =>
    Object.entries(config.Web ?? {})
      .filter(([, web]) => leadsTo(web.Handlers?.["/"]?.Proxy, port))
      .map(([host]) => ({ host, funnel: configs.some((c) => c.AllowFunnel?.[host]) })),
  );
  // The default port first: its address is the shortest to read.
  const best = found.filter((f) => !f.funnel).sort((a, b) => Number(b.host.endsWith(":443")) - Number(a.host.endsWith(":443")))[0];
  if (best) return { url: `https://${best.host.replace(/:443$/, "")}`, problem: null };
  return { url: null, problem: found.length ? "funnel" : "not-served" };
}

/** Where the CLI is when it is not on the PATH (the macOS app). */
const COMMANDS = process.platform === "darwin" ? ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"] : ["tailscale"];

/** Reads the configuration of `tailscale serve`, never changes it. Null without a running Tailscale. */
export function readServeStatus(): Promise<ServeStatus | null> {
  return readStatus<ServeStatus>(["serve", "status", "--json"]);
}

/** Before Serve or Funnel is configured, only the node status has the machine's DNS name. */
export async function readTailnetHost(): Promise<string | null> {
  const status = await readStatus<{ BackendState?: string; Self?: { DNSName?: string; Online?: boolean } }>(["status", "--json", "--peers=false"]);
  if (status?.BackendState !== "Running" || status.Self?.Online === false) return null;
  const name = status.Self?.DNSName;
  return typeof name === "string" ? name.replace(/\.$/, "") || null : null;
}

async function readStatus<T>(args: string[]): Promise<T | null> {
  for (const command of COMMANDS) {
    const output = await new Promise<string | null>((resolve) =>
      execFile(command, args, { timeout: 5000, windowsHide: true }, (err, stdout) => resolve(err ? null : stdout)),
    );
    if (output === null) continue;
    try {
      return JSON.parse(output || "{}") as T;
    } catch {
      return null;
    }
  }
  return null;
}
