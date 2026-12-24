import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.ts";
import { McpManager } from "../src/mcp/manager.ts";
import { Store } from "../src/store.ts";
import { EventBus } from "../src/turns.ts";

/** The least a stdio server can be. */
const SERVER = `
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const answers = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" } }),
    "tools/list": () => ({ tools: [{ name: "one", inputSchema: { type: "object" } }] }),
  };
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: answers[method]?.() ?? {} }));
});`;

describe("MCP servers Yume starts", () => {
  let dir: string;
  let sqlite: ReturnType<typeof openDb>["sqlite"];
  let mcp: McpManager;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-mcp-"));
    const opened = openDb(join(dir, "db.sqlite"));
    sqlite = opened.sqlite;
    mcp = new McpManager(new Store(opened.db), new EventBus(), "test");
  });
  afterEach(async () => {
    await mcp.closeAll();
    sqlite.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const script = (source: string) => {
    writeFileSync(join(dir, "server.cjs"), source);
    return join(dir, "server.cjs");
  };
  const start = (command: string, args: string[]) => {
    const { id } = mcp.add({ name: "s", enabled: false, transport: { type: "stdio", command, args } });
    return mcp.connect(id);
  };

  it("connects to a server that logs more than a pipe holds", async () => {
    const { state } = await start(process.execPath, [script(`require("node:fs").writeSync(2, "log ".repeat(100_000));${SERVER}`)]);
    expect(state).toEqual({ status: "connected", toolCount: 1, serverVersion: "1" });
  });

  it("tells why a server does not start", async () => {
    const { state } = await start(process.execPath, [script(`console.error("Set API_KEY first"); process.exit(1);`)]);
    expect(state).toEqual({ status: "error", error: expect.stringContaining("Set API_KEY first") });
  });

  describe.runIf(process.platform === "win32")("behind a batch file, deaf to the end of their input", () => {
    const deaf = (rest: string) => {
      const server = script(`require("node:fs").writeFileSync(${JSON.stringify(join(dir, "pid"))}, String(process.pid)); setInterval(() => {}, 1000);${rest}`);
      writeFileSync(join(dir, "server.cmd"), `@"${process.execPath}" "${server}"\r\n`);
      return start(join(dir, "server.cmd"), []);
    };
    const runs = () => {
      try {
        return process.kill(Number(readFileSync(join(dir, "pid"), "utf8")), 0);
      } catch {
        return false;
      }
    };

    it("end once disconnected", async () => {
      const { id, state } = await deaf(SERVER);
      expect(state.status).toBe("connected");
      expect(runs()).toBe(true);
      await mcp.disconnect(id);
      await expect.poll(runs, { timeout: 5000 }).toBe(false);
    });

    it("end when they refuse the connection", async () => {
      const refusal = `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => console.log(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(line).id, error: { code: 1, message: "no" } })));`;
      const { state } = await deaf(refusal);
      expect(state).toMatchObject({ status: "error" });
      await expect.poll(runs, { timeout: 8000 }).toBe(false);
    });
  });
});
