import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { applyMessageEvent, PROTOCOL_VERSION, type DaemonEvent, type Message, type ServerFrame } from "@yume/protocol";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { McpManager } from "../src/mcp/manager.ts";
import { createRegistry } from "../src/providers/registry.ts";
import { runProcess } from "../src/providers/process.ts";
import { startServer } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

let server: Server;
let dir: string;
let url: string;
const TOKEN = "t".repeat(43);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yume-test-"));
  const config = loadConfig(["--port", "0", "--data-dir", dir], { YUME_TOKEN: TOKEN } as NodeJS.ProcessEnv);
  const { db } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: "pipe", enableMock: true });
  const turns = new TurnRunner(store, providers, bus);
  const mcp = new McpManager(store, bus, "test");
  const info = { name: "yume-daemon" as const, version: "test", mode: "local" as const, platform: "linux", hostname: "test", dataDir: dir };
  server = await startServer({ config, info, store, providers, turns, mcp, bus });
  const addr = server.address();
  url = `ws://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/ws`;
});

afterAll(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

function connect(token = TOKEN) {
  const ws = new WebSocket(url);
  const events: DaemonEvent[] = [];
  const pending = new Map<number, (f: ServerFrame) => void>();
  let seq = 0;
  const ready = new Promise<void>((resolve, reject) => {
    ws.on("open", () => ws.send(JSON.stringify({ t: "auth", token, client: "test", protocol: PROTOCOL_VERSION })));
    ws.on("close", (code) => reject(new Error(`closed ${code}`)));
    ws.on("message", (raw) => {
      const f = JSON.parse(String(raw)) as ServerFrame;
      if (f.t === "hello") resolve();
      else if (f.t === "res") pending.get(f.id)?.(f);
      else if (f.t === "evt") events.push(f.event);
    });
  });
  const call = <T>(method: string, params: unknown = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (f) => (f.t === "res" && f.ok ? resolve(f.result as T) : reject(new Error(JSON.stringify(f)))));
      ws.send(JSON.stringify({ t: "req", id, method, params }));
    });
  return { ws, ready, call, events };
}

describe("daemon WebSocket", () => {
  it("refuse un mauvais jeton", async () => {
    const c = connect("mauvais");
    await expect(c.ready).rejects.toThrow("closed 4401");
  });

  it("joue un tour complet avec le provider démo et persiste le résultat", async () => {
    const c = connect();
    await c.ready;
    const providers = await c.call<{ id: string; availability: { state: string } }[]>("providers.list");
    expect(providers.find((p) => p.id === "mock")?.availability.state).toBe("ready");
    expect(providers.find((p) => p.id === "gemini")?.availability.state).toBe("planned");

    const project = await c.call<{ id: string }>("projects.create", { name: "Yume", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "nuage" });
    await c.call("threads.subscribe", { threadId: thread.id });
    await c.call("threads.send", { threadId: thread.id, text: "Ajoute un mode nuit" });

    await waitFor(() => c.events.some((e) => e.type === "turn.completed"), 10_000);

    let live: Message[] = [];
    for (const e of c.events) live = applyMessageEvent(live, e as never);
    const stored = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    expect(stored).toHaveLength(2);
    expect(stored[1]!.state).toBe("complete");
    expect(stored[1]!.parts.filter((p) => p.kind === "tool")).toHaveLength(2);
    // Ce que l'UI reconstruit à partir du flux est identique à ce qui est persisté.
    expect(live.map((m) => m.parts)).toEqual(stored.map((m) => m.parts));

    const threads = await c.call<{ title: string; status: string }[]>("threads.list", { projectId: project.id });
    expect(threads[0]).toMatchObject({ title: "Ajoute un mode nuit", status: "idle" });
    c.ws.close();
  });
});

describe("runProcess", () => {
  it("lit stdout ligne à ligne en mode pipe et en mode pty", async () => {
    for (const mode of ["pipe", "pty"] as const) {
      const lines: string[] = [];
      const res = await runProcess(mode, {
        command: process.execPath,
        args: ["-e", "console.log(JSON.stringify({a:1}));console.log('fin')"],
        cwd: dir,
        signal: new AbortController().signal,
        onLine: (l) => lines.push(l),
      });
      expect(res.exitCode).toBe(0);
      expect(lines.filter(Boolean)).toEqual(['{"a":1}', "fin"]);
    }
  });
});

async function waitFor(cond: () => boolean, timeout: number) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
}
