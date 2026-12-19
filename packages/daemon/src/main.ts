#!/usr/bin/env -S npx tsx
import type { DaemonInfo } from "@yume/protocol";
import { loadConfig, writeConnectionFile } from "./config.ts";
import { openDb } from "./db/index.ts";
import { homedir } from "node:os";
import { McpManager } from "./mcp/manager.ts";
import { APPROVAL_TOOL, THREAD_HEADER } from "./mcp/yume-server.ts";
import { createRegistry } from "./providers/registry.ts";
import { startServer } from "./server.ts";
import { Store } from "./store.ts";
import { TerminalManager } from "./terminal.ts";
import { ThreadService } from "./threads.ts";
import { EventBus, TurnRunner } from "./turns.ts";

const VERSION = "0.1.0";

async function main() {
  const config = loadConfig();
  const { sqlite, db } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: config.processMode, enableMock: config.enableMock });
  const connectHost = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const mcpUrl = `http://${connectHost.includes(":") ? `[${connectHost}]` : connectHost}:${config.port}/mcp`;
  const turns = new TurnRunner(store, providers, bus, {
    dataDir: config.dataDir,
    // Agents run on the daemon's machine: they reach Yume's MCP server locally.
    yumeMcp: config.disableYumeMcp
      ? undefined
      : (threadId) => ({
          url: mcpUrl,
          token: config.token,
          approvalTool: `mcp__yume__${APPROVAL_TOOL}`,
          headers: { Authorization: `Bearer ${config.token}`, [THREAD_HEADER]: threadId },
        }),
  });
  const terminals = new TerminalManager(bus);
  const threads = new ThreadService({ store, providers, turns, terminals, bus, dataDir: config.dataDir });
  const mcp = new McpManager(store, bus, VERSION);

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
  };

  if (config.mode === "remote" && !process.env.YUME_TOKEN) {
    console.warn("[yume] Remote mode: put the daemon behind TLS (Caddy, Tailscale, ...); the token is in", config.dataDir);
  }

  const server = await startServer({ config, info, store, providers, turns, threads, terminals, mcp, bus });
  const connectionFile = writeConnectionFile(config);
  mcp.connectEnabled();

  console.log(`[yume] daemon ${VERSION} ready on ws://${config.host}:${config.port}/ws (${config.mode}, ${config.processMode})`);
  console.log(`[yume] data: ${config.dataDir}, connection: ${connectionFile}`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    turns.interruptAll();
    terminals.closeAll();
    await mcp.closeAll();
    server.close();
    sqlite.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[yume] startup failed:", err);
  process.exit(1);
});
