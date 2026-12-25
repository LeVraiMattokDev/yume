import type { ChildProcess } from "node:child_process";
import { Resolver } from "node:dns/promises";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TunnelStatus } from "@yume/protocol";
import { killTree, resolveCommand, spawnCommand } from "./providers/process.ts";
import type { EventBus } from "./turns.ts";

const COMMAND = "cloudflared";
/** Time for Cloudflare to answer with an address. */
const START_MS = 30_000;
const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/;
/** The first connection to Cloudflare: the address does not lead anywhere before. */
const CONNECTED = /Registered tunnel connection/;

/** The name of a new tunnel can take minutes to exist, long after cloudflared gives it. */
const NAME_EVERY_MS = 10_000;
const NAME_MS = 10 * 60_000;

/**
 * Waits for a name to exist. A phone sent there too early would be told that there is no such
 * address, and its network would keep that answer for a while. Public resolvers are asked, so that
 * the one of this computer does not keep it either.
 */
export async function nameExists(host: string, wanted: () => boolean, { lookup = publicLookup, everyMs = NAME_EVERY_MS, forMs = NAME_MS } = {}): Promise<void> {
  const deadline = Date.now() + forMs;
  while (wanted() && Date.now() < deadline) {
    try {
      await lookup(host);
      return;
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      // They cannot be reached from here: nothing to learn by waiting.
      if (code !== "ENOTFOUND" && code !== "ENODATA") return;
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

async function publicLookup(host: string) {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  resolver.setServers(["1.1.1.1", "8.8.8.8"]);
  await resolver.resolve4(host);
}

/** Reads what cloudflared prints: the address, once it leads here. */
export function readTunnelOutput(output: string): string | null {
  // Its own API is on the same domain, and is named in some errors.
  const url = output.match(new RegExp(ADDRESS, "g"))?.find((u) => u !== "https://api.trycloudflare.com");
  return url && CONNECTED.test(output) ? url : null;
}

const OFF: TunnelStatus = { state: "off", url: null, problem: null };

/** The door the tunnel leads to. `close` also cuts who is connected through it. */
export interface Gateway {
  port: number;
  close: () => void;
}

export interface TunnelOptions {
  bus: EventBus;
  dataDir: string;
  spawn?: (args: string[]) => ChildProcess;
  installed?: () => boolean;
  nameExists?: typeof nameExists;
}

/**
 * A public address for paired phones, from a Cloudflare quick tunnel: no account, a new random
 * address each time. Off until the user asks for it, and never back by itself after a restart.
 * It leads to the gateway only (see `server.ts`), not to the port of the daemon.
 */
export class TunnelService {
  /** Opens the door the tunnel leads to, on a free loopback port. Given by the server. */
  openGateway: (() => Promise<Gateway>) | null = null;
  private status: TunnelStatus = OFF;
  private child: ChildProcess | null = null;
  private gateway: Gateway | null = null;
  private starting: Promise<TunnelStatus> | null = null;
  /** Ends the start in progress at once: its program takes a moment to go. */
  private giveUp = () => {};

  constructor(private readonly opts: TunnelOptions) {}

  get(): TunnelStatus {
    return this.status;
  }

  /** Answers once the address leads here, or failed. That takes minutes: `get` and the events tell where it is. */
  start(): Promise<TunnelStatus> {
    if (this.status.state === "on") return Promise.resolve(this.status);
    this.starting ??= this.open()
      .catch((err: unknown) => {
        console.error("[tunnel]", err);
        this.close();
        return this.set({ state: "failed", url: null, problem: "refused" });
      })
      .finally(() => (this.starting = null));
    return this.starting;
  }

  stop(): TunnelStatus {
    this.close();
    this.set(OFF);
    this.giveUp();
    return OFF;
  }

  private async open(): Promise<TunnelStatus> {
    const { nameExists: exists = nameExists, installed = () => resolveCommand(COMMAND, process.env, true) !== null, spawn = (args) => spawnCommand(COMMAND, args, { stdio: ["ignore", "ignore", "pipe"] }) } = this.opts;
    if (!this.openGateway) throw new Error("No gateway to open");
    if (!installed()) return this.set({ state: "failed", url: null, problem: "missing" });
    this.set({ state: "starting", url: null, problem: null });
    const gateway = await this.openGateway();
    // Stopped meanwhile.
    if (this.status.state !== "starting") {
      gateway.close();
      return this.status;
    }
    this.gateway = gateway;
    // A configuration of the user (a named tunnel) would take over: this tunnel has its own, empty.
    const config = join(this.opts.dataDir, "cloudflared.yml");
    writeFileSync(config, "no-autoupdate: true\n");

    return new Promise((resolve) => {
      this.giveUp = () => resolve(OFF);
      let output = "";
      let given = false;
      let child: ChildProcess;
      const fail = () => {
        clearTimeout(timer);
        if (this.child !== child) return;
        this.close();
        console.error(`[tunnel] ${output.trim().split("\n").slice(-5).join("\n")}`);
        resolve(this.set({ state: "failed", url: null, problem: "refused" }));
      };
      const timer = setTimeout(fail, START_MS);
      try {
        child = spawn(["tunnel", "--config", config, "--url", `http://127.0.0.1:${gateway.port}`]);
      } catch {
        clearTimeout(timer);
        this.close();
        return resolve(this.set({ state: "failed", url: null, problem: "missing" }));
      }
      this.child = child;
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
        if (this.child !== child || given) return;
        output = (output + chunk).slice(-20_000);
        const url = readTunnelOutput(output);
        if (!url) return;
        given = true;
        clearTimeout(timer);
        const mine = () => this.child === child;
        // Stopped or failed meanwhile: said already.
        void exists(new URL(url).hostname, mine).then(() => mine() && resolve(this.set({ state: "on", url, problem: null })));
      });
      child.on("error", fail);
      // Also once it was on: the address is gone with it.
      child.on("exit", fail);
    });
  }

  private close() {
    const { child, gateway } = this;
    this.child = null;
    this.gateway = null;
    killTree(child?.pid);
    gateway?.close();
  }

  private set(status: TunnelStatus): TunnelStatus {
    this.status = status;
    this.opts.bus.publish({ type: "tunnel.updated", tunnel: status });
    return status;
  }
}
