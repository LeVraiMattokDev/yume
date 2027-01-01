import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { PROTOCOL_VERSION, type DaemonEvent, type RpcMethod, type RpcParams, type RpcResults, type ServerFrame } from "@yume/protocol";
import { ArtifactService } from "../../src/artifacts.ts";
import { BakuService } from "../../src/baku/service.ts";
import { BakuStore } from "../../src/baku/store.ts";
import { describeBakuTool } from "../../src/baku/tools.ts";
import { CompareService } from "../../src/compare.ts";
import { loadConfig } from "../../src/config.ts";
import { openDb } from "../../src/db/index.ts";
import { DeviceService } from "../../src/devices.ts";
import { Looker } from "../../src/design/look.ts";
import { McpManager } from "../../src/mcp/manager.ts";
import { APPROVAL_TOOL, THREAD_HEADER } from "../../src/mcp/yume-server.ts";
import { createRegistry } from "../../src/providers/registry.ts";
import { PushService } from "../../src/push.ts";
import { startServer } from "../../src/server.ts";
import type { readServeStatus } from "../../src/tailscale.ts";
import { SettingsService } from "../../src/settings.ts";
import { Store } from "../../src/store.ts";
import { T3ImportService } from "../../src/t3/import.ts";
import { TerminalManager } from "../../src/terminal.ts";
import { ThreadService } from "../../src/threads.ts";
import { TunnelService, type TunnelOptions } from "../../src/tunnel.ts";
import { EventBus, TurnRunner } from "../../src/turns.ts";
import { UsageService } from "../../src/usage.ts";

export const TOKEN = "t".repeat(43);

export interface DaemonOptions {
  webDir?: string | null;
  serveStatus?: typeof readServeStatus;
  /** The push service: never the real one. */
  pushFetch?: typeof fetch;
  tunnelOptions?: Pick<TunnelOptions, "spawn" | "installed" | "nameExists">;
  heartbeatMs?: number;
  /** Agents get the note about the other providers, as in main.ts. */
  providerNote?: boolean;
}

/** A whole daemon on a free port with the demo agent, wired as in main.ts. */
export async function startDaemon({ webDir = null, serveStatus, pushFetch = async () => Response.json({}), tunnelOptions, heartbeatMs, providerNote }: DaemonOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "yume-daemon-"));
  // Never the app of the repository: whether it is built must not change a test.
  const config = { ...loadConfig(["--port", "0", "--data-dir", dir], { YUME_TOKEN: TOKEN } as NodeJS.ProcessEnv), webDir };
  const { db, sqlite } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: "pipe", enableMock: true });
  const settings = new SettingsService(store);
  providers.useSettings(settings);
  settings.listen({ settings: (s) => bus.publish({ type: "settings.updated", settings: s }), models: () => bus.publish({ type: "providers.changed" }) });
  providers.onChange = () => bus.publish({ type: "providers.changed" });
  let port = 0;
  const turns = new TurnRunner(store, providers, bus, {
    dataDir: dir,
    // Off unless a test is about it: it waits for every CLI of the machine to answer.
    ...(providerNote ? { providerSettings: () => settings.get() } : {}),
    yumeMcp: (threadId) => ({
      url: `http://127.0.0.1:${port}/mcp`,
      token: TOKEN,
      approvalTool: `mcp__yume__${APPROVAL_TOOL}`,
      headers: { Authorization: `Bearer ${TOKEN}`, [THREAD_HEADER]: threadId },
    }),
  });
  const terminals = new TerminalManager(bus);
  const threads = new ThreadService({ store, providers, turns, terminals, bus, settings, dataDir: dir });
  const bakus = new BakuService({ store, data: new BakuStore(db), providers, settings, threads, turns, bus, dataDir: dir, remote: false });
  turns.baku = { brief: (t) => bakus.brief(t), describeTool: (t, name, args) => describeBakuTool(name, args, (ref) => bakus.nameOf(t.bakuId!, ref)) };
  const devices = new DeviceService({ db, bus, token: TOKEN, hostname: "test" });
  const tunnel = new TunnelService({ bus, dataDir: dir, installed: () => false, nameExists: async () => {}, ...tunnelOptions });
  const push = new PushService({ store, devices, queued: (threadId) => turns.queue(threadId).length > 0, fetch: pushFetch });
  bus.on("event", (event) => push.onEvent(event));
  const looker = new Looker();
  const server = await startServer({
    config,
    info: { name: "yume-daemon", version: "test", mode: "local", platform: process.platform, hostname: "test", homeDir: dir, dataDir: dir, mcpUrl: "", port: 0, publicMcpUrl: null },
    store,
    providers,
    turns,
    threads,
    compare: new CompareService({ store, turns, threads, bus }),
    terminals,
    mcp: new McpManager(store, bus, "test"),
    bus,
    settings,
    usage: new UsageService(store, settings, providers, {}),
    bakus,
    artifacts: new ArtifactService({ db, turns, bus }),
    looker,
    t3: new T3ImportService({ store, providers, settings, threads, turns, bus, dataDir: dir, home: join(dir, "t3") }),
    devices,
    tunnel,
    heartbeatMs,
    serveStatus,
  });
  port = (server.address() as AddressInfo).port;

  const stop = async () => {
    tunnel.stop();
    turns.interruptAll();
    terminals.closeAll();
    await Promise.all([bakus.stop(), looker.stop(), providers.release()]);
    server.closeAllConnections();
    server.close();
    sqlite.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  return { dir, port, sqlite, store, turns, bakus, providers, bus, devices, tunnel, stop, connect: () => connect(port) };
}

export type TestDaemon = Awaited<ReturnType<typeof startDaemon>>;

/** A signed-in client, with every event it received. */
export async function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const events: DaemonEvent[] = [];
  const pending = new Map<number, (f: Extract<ServerFrame, { t: "res" }>) => void>();
  let seq = 0;
  await new Promise<void>((resolve, reject) => {
    ws.on("open", () => ws.send(JSON.stringify({ t: "auth", token: TOKEN, client: "test", protocol: PROTOCOL_VERSION })));
    ws.on("error", reject);
    ws.on("message", (raw) => {
      const f = JSON.parse(String(raw)) as ServerFrame;
      if (f.t === "hello") resolve();
      else if (f.t === "res") pending.get(f.id)?.(f);
      else if (f.t === "evt") events.push(f.event);
    });
  });
  const call = <M extends RpcMethod>(method: M, params: RpcParams<M>) =>
    new Promise<RpcResults[M]>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (f) => (f.ok ? resolve(f.result as RpcResults[M]) : reject(new Error(f.error?.message))));
      ws.send(JSON.stringify({ t: "req", id, method, params }));
    });
  return { ws, call, events };
}

export async function until<T>(what: string, check: () => T | undefined | null | false, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
