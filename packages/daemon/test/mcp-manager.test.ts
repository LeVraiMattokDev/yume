import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { DaemonEvent } from "@yume/protocol";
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

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe("MCP servers Yume starts", () => {
  let dir: string;
  let sqlite: ReturnType<typeof openDb>["sqlite"];
  let mcp: McpManager;
  let bus: EventBus;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-mcp-"));
    const opened = openDb(join(dir, "db.sqlite"));
    sqlite = opened.sqlite;
    mcp = new McpManager(new Store(opened.db), (bus = new EventBus()), "test");
  });
  afterEach(async () => {
    await mcp.closeAll();
    sqlite.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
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

  it("tells that a command is not installed", async () => {
    expect((await start("yume-no-such-command", ["--stdio"])).state).toEqual({ status: "error", error: "Command not found: yume-no-such-command" });
    expect((await start("./no-such-script", [])).state).toEqual({ status: "error", error: "Command not found: ./no-such-script" });
  });

  it("starts a command from the folder and the PATH of the server", async () => {
    const windows = process.platform === "win32";
    const file = windows ? "here.cmd" : "here";
    const server = script(SERVER);
    writeFileSync(join(dir, file), windows ? `@"${process.execPath}" "${server}"\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${server}"\n`, { mode: 0o755 });
    const connect = (transport: { command: string; cwd?: string; env?: Record<string, string> }) => mcp.connect(mcp.add({ name: "s", enabled: false, transport: { type: "stdio", ...transport } }).id);
    expect((await connect({ command: `./${file}`, cwd: dir })).state).toMatchObject({ status: "connected" });
    expect((await connect({ command: "here", env: { PATH: [dir, process.env.PATH].join(delimiter) } })).state).toMatchObject({ status: "connected" });
  });

  it("tells that a server stopped by itself", async () => {
    const { id, state } = await start(process.execPath, [script(`${SERVER} setTimeout(() => { console.error("Out of memory"); process.exit(1); }, 500);`)]);
    expect(state.status).toBe("connected");
    await expect.poll(() => mcp.list()[0]!.state, { timeout: 5000 }).toEqual({ status: "error", error: expect.stringContaining("Out of memory") });
    expect(mcp.tools(id)).toEqual([]);
  });

  describe("while they are still connecting", () => {
    /** A server slow to answer, once started. It writes down each process it runs as. */
    const add = async () => {
      const source = `require("node:fs").appendFileSync(${JSON.stringify(join(dir, "pids"))}, process.pid + "\\n");${SERVER.replace("console.log(", "setTimeout(console.log, 300, ")}`;
      const { id } = mcp.add({ name: "s", enabled: true, transport: { type: "stdio", command: process.execPath, args: [script(source)] } });
      await expect.poll(() => existsSync(join(dir, "pids")), { timeout: 5000 }).toBe(true);
      return id;
    };
    const running = () =>
      readFileSync(join(dir, "pids"), "utf8")
        .trim()
        .split("\n")
        .filter((pid) => isRunning(Number(pid))).length;

    it("run once when they are connected twice", async () => {
      expect((await mcp.connect(await add())).state.status).toBe("connected");
      await expect.poll(running, { timeout: 5000 }).toBe(1);
      await mcp.closeAll();
      await expect.poll(running, { timeout: 5000 }).toBe(0);
    });

    it("stay off when they are turned off", async () => {
      const id = await add();
      const connecting = mcp.connect(id);
      await mcp.update(id, { enabled: false });
      await connecting;
      expect(mcp.list()[0]!.state).toEqual({ status: "disconnected" });
      expect(running()).toBe(0);
    });

    it("are not heard of again once removed", async () => {
      const id = await add();
      const connecting = mcp.connect(id);
      await mcp.remove(id);
      const events: DaemonEvent[] = [];
      bus.on("event", (e) => events.push(e));
      await connecting;
      expect(events).toEqual([]);
      expect(running()).toBe(0);
    });
  });

  describe.runIf(process.platform === "win32")("behind a batch file, deaf to the end of their input", () => {
    const deaf = (rest: string) => {
      const server = script(`require("node:fs").writeFileSync(${JSON.stringify(join(dir, "pid"))}, String(process.pid)); setInterval(() => {}, 1000);${rest}`);
      writeFileSync(join(dir, "server.cmd"), `@"${process.execPath}" "${server}"\r\n`);
      return start(join(dir, "server.cmd"), []);
    };
    const runs = () => isRunning(Number(readFileSync(join(dir, "pid"), "utf8")));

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
