#!/usr/bin/env -S npx tsx
import { once } from "node:events";
import { createServer } from "node:net";
import type { DaemonInfo } from "@yume/protocol";
import { cleanAppImageEnv } from "./appimage-env.ts";
import { ArtifactService } from "./artifacts.ts";
import { BakuService } from "./baku/service.ts";
import { BakuStore } from "./baku/store.ts";
import { describeBakuTool } from "./baku/tools.ts";
import { loadConfig, removeConnectionFile, writeConnectionFile, type DaemonConfig } from "./config.ts";
import { CompareService } from "./compare.ts";
import { openDb } from "./db/index.ts";
import { DeviceService } from "./devices.ts";
import { Looker } from "./design/look.ts";
import { findEditor } from "./git.ts";
import { homedir } from "node:os";
import { McpManager } from "./mcp/manager.ts";
import { GRANT_HEADER, taskProof } from "./gateway.ts";
import { APPROVAL_TOOL, THREAD_HEADER } from "./mcp/yume-server.ts";
import { PriceFeed } from "./price-feed.ts";
import { augmentPathLocal, augmentPathRegistryAsync } from "./providers/process.ts";
import { createRegistry } from "./providers/registry.ts";
import { PushService } from "./push.ts";
import { startServer } from "./server.ts";
import { SettingsService } from "./settings.ts";
import { Store } from "./store.ts";
import { T3ImportService } from "./t3/import.ts";
import { TerminalManager } from "./terminal.ts";
import { ThreadService } from "./threads.ts";
import { TunnelService } from "./tunnel.ts";
import { EventBus, TurnRunner } from "./turns.ts";
import { UsageService } from "./usage.ts";
import { VERSION } from "./version.ts";

async function main() {
  // Before anything starts a program: they all inherit this environment.
  cleanAppImageEnv();
  // Before any CLI lookup: the desktop app may start the daemon with a partial PATH.
  augmentPathLocal();
  // Read the Windows registry PATH concurrently with port check, database open, and server startup.
  const regPath = augmentPathRegistryAsync();
  const config = loadConfig();
  // Opening the database ends the turns it finds: not those of a daemon that already runs.
  await assertAlone(config);
  const { sqlite, db } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: config.processMode, enableMock: config.enableMock });
  const settings = new SettingsService(store);
  providers.useSettings(settings);
  settings.listen({
    settings: (s) => bus.publish({ type: "settings.updated", settings: s }),
    models: () => bus.publish({ type: "providers.changed" }),
  });
  providers.onChange = () => bus.publish({ type: "providers.changed" });
  const usage = new UsageService(store, settings, providers);
  const priceFeed = config.disablePriceFeed ? null : new PriceFeed(store);
  const connectHost = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const mcpUrl = `http://${connectHost.includes(":") ? `[${connectHost}]` : connectHost}:${config.port}/mcp`;
  const turns = new TurnRunner(store, providers, bus, {
    dataDir: config.dataDir,
    shareContext: () => settings.get().shareContext,
    replySuggestions: () => settings.get().replySuggestions !== false,
    autoCompact: () => settings.get().autoCompact,
    providerSettings: () => settings.get(),
    learn: {
      resolution: (providerId, alias, full) => settings.recordResolution(providerId, alias, full),
      models: (providerId, models) => settings.recordOfferedModels(providerId, models),
      efforts: (providerId, model, efforts) => settings.recordEfforts(providerId, model, efforts),
      quota: (providerId, quota) => settings.recordQuota(providerId, quota),
    },
    // Agents run on the daemon's machine: they reach Yume's MCP server locally.
    yumeMcp: config.disableYumeMcp
      ? undefined
      : (threadId) => ({
          url: mcpUrl,
          token: config.token,
          approvalTool: `mcp__yume__${APPROVAL_TOOL}`,
          headers: {
            Authorization: `Bearer ${config.token}`,
            [THREAD_HEADER]: threadId,
            ...(process.env.YUME_LOCAL_PROXY === "1" ? { [GRANT_HEADER]: taskProof(threadId) } : {}),
          },
        }),
  });
  const terminals = new TerminalManager(bus);
  const threads = new ThreadService({ store, providers, turns, terminals, bus, settings, dataDir: config.dataDir });
  const compare = new CompareService({ store, turns, threads, bus });
  const mcp = new McpManager(store, bus, VERSION);
  const bakus = new BakuService({ store, data: new BakuStore(db), providers, settings, threads, turns, bus, dataDir: config.dataDir, remote: config.mode === "remote" });
  const artifacts = new ArtifactService({ db, turns, bus });
  const looker = new Looker();
  const t3 = new T3ImportService({ store, providers, settings, threads, turns, bus, dataDir: config.dataDir });
  const devices = new DeviceService({ db, bus, token: config.token, hostname: config.hostname });
  const tunnel = new TunnelService({ bus, dataDir: config.dataDir });
  const push = new PushService({ store, devices, queued: (threadId) => turns.queue(threadId).length > 0 });
  bus.on("event", (event) => push.onEvent(event));
  turns.baku = {
    brief: (thread) => bakus.brief(thread),
    describeTool: (thread, name, args) => describeBakuTool(name, args, (ref) => bakus.nameOf(thread.bakuId!, ref)),
  };

  const info: DaemonInfo = {
    name: "yume-daemon",
    version: VERSION,
    mode: config.mode,
    platform: config.platform,
    hostname: config.hostname,
    homeDir: homedir(),
    dataDir: config.dataDir,
    mcpUrl,
    port: config.port,
    publicMcpUrl: config.publicUrl ? `${config.publicUrl}/mcp` : null,
    frame: true,
    web: config.webDir !== null,
    editor: findEditor(),
    devices: true,
    sendReceipts: true,
    draftPreview: true,
  };
  void regPath.then((changed) => {
    if (info.editor === null) info.editor = findEditor();
    if (changed) {
      providers.invalidate();
      bus.publish({ type: "providers.changed" });
    }
  });

  if (config.mode === "remote" && !process.env.YUME_TOKEN?.trim()) {
    console.warn("[yume] Remote mode: put the daemon behind TLS (Caddy, Tailscale, ...); the token is in", config.dataDir);
  }

  const server = await startServer({ config, info, store, providers, turns, threads, compare, terminals, mcp, bus, settings, usage, bakus, artifacts, looker, t3, devices, tunnel });
  const connectionFile = writeConnectionFile(config);
  mcp.connectEnabled();
  priceFeed?.start();
  bakus.start();

  console.log(`[yume] daemon ${VERSION} ready on ws://${config.host}:${config.port}/ws (${config.mode}, ${config.processMode})`);
  console.log(`[yume] data: ${config.dataDir}, connection: ${connectionFile}`);
  if (config.webDir) console.log(`[yume] app for phones and browsers: http://${connectHost}:${config.port}/`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    removeConnectionFile(connectionFile);
    priceFeed?.stop();
    tunnel.stop();
    turns.interruptAll();
    terminals.closeAll();
    // Closed properly, their browsers keep the sites they are signed in to.
    await Promise.all([bakus.stop(), looker.stop()]);
    await mcp.closeAll();
    server.close();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

/** Fails when another daemon holds the port. */
async function assertAlone({ port, host }: DaemonConfig) {
  const probe = createServer().listen(port, host);
  await once(probe, "listening");
  probe.close();
  await once(probe, "close");
}

main().catch((err) => {
  console.error("[yume] startup failed:", err);
  process.exit(1);
});
