#!/usr/bin/env -S npx tsx
import type { DaemonInfo } from "@yume/protocol";
import { loadConfig, writeConnectionFile } from "./config.ts";
import { openDb } from "./db/index.ts";
import { McpManager } from "./mcp/manager.ts";
import { createRegistry } from "./providers/registry.ts";
import { startServer } from "./server.ts";
import { Store } from "./store.ts";
import { EventBus, TurnRunner } from "./turns.ts";

const VERSION = "0.1.0";

async function main() {
  const config = loadConfig();
  const { sqlite, db } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: config.processMode, enableMock: config.enableMock });
  const turns = new TurnRunner(store, providers, bus);
  const mcp = new McpManager(store, bus, VERSION);

  const info: DaemonInfo = {
    name: "yume-daemon",
    version: VERSION,
    mode: config.mode,
    platform: config.platform,
    hostname: config.hostname,
    dataDir: config.dataDir,
  };

  if (config.mode === "remote" && !process.env.YUME_TOKEN) {
    console.warn("[yume] Mode distant : place le daemon derrière TLS (Caddy, Tailscale…) ; le jeton est dans", config.dataDir);
  }

  const server = await startServer({ config, info, store, providers, turns, mcp, bus });
  const connectionFile = writeConnectionFile(config);
  mcp.connectEnabled();

  console.log(`[yume] daemon ${VERSION} prêt sur ws://${config.host}:${config.port}/ws (${config.mode}, ${config.processMode})`);
  console.log(`[yume] données : ${config.dataDir} — connexion : ${connectionFile}`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    turns.interruptAll();
    await mcp.closeAll();
    server.close();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[yume] échec du démarrage :", err);
  process.exit(1);
});
