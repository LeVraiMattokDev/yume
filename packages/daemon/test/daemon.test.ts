import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { get, type Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { sql } from "drizzle-orm";
import { applyMessageEvent, PROTOCOL_VERSION, proofOf, type DaemonEvent, type Message, type QueuedMessage, type ServerFrame, type TerminalSession } from "@yume/protocol";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ArtifactService } from "../src/artifacts.ts";
import { DeviceService } from "../src/devices.ts";
import { Looker } from "../src/design/look.ts";
import { BakuService } from "../src/baku/service.ts";
import { BakuStore } from "../src/baku/store.ts";
import { CompareService } from "../src/compare.ts";
import * as git from "../src/git.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { McpManager } from "../src/mcp/manager.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { createRegistry, type ProviderRegistry } from "../src/providers/registry.ts";
import { runProcess } from "../src/providers/process.ts";
import type { ProviderAdapter } from "../src/providers/types.ts";
import { startServer } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { T3ImportService } from "../src/t3/import.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { TunnelService } from "../src/tunnel.ts";
import { SettingsService } from "../src/settings.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";
import { UsageService } from "../src/usage.ts";

let server: Server;
let store: Store;
let dir: string;
let url: string;
let mcpUrl: string;
let repo: string;
let registry: ProviderRegistry;
let database: ReturnType<typeof openDb>["db"];
let sqlite: ReturnType<typeof openDb>["sqlite"];
const TOKEN = "t".repeat(43);

// Cursor reads its candidates at import time. Do not start installed CLIs or depend on their login state.
vi.hoisted(() => {
  for (const agent of ["CLAUDE", "CODEX", "GEMINI", "CURSOR", "AGY", "VIBE_ACP"]) {
    vi.stubEnv(`YUME_${agent}_BIN`, `${import.meta.dirname}/fixtures/not-installed/${agent}`);
  }
  vi.stubEnv("YUME_NO_ACP", "");
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yume-test-"));
  // The models of whoever runs the tests stay out of them.
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(dir, "claude"));
  vi.stubEnv("CODEX_HOME", join(dir, "codex"));
  const config = loadConfig(["--port", "0", "--data-dir", dir], { YUME_TOKEN: TOKEN } as NodeJS.ProcessEnv);
  const opened = openDb(config.dbPath);
  const { db } = opened;
  sqlite = opened.sqlite;
  database = db;
  store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: "pipe", enableMock: true });
  registry = providers;
  const settings = new SettingsService(store);
  providers.useSettings(settings);
  settings.listen({
    settings: (s) => bus.publish({ type: "settings.updated", settings: s }),
    models: () => bus.publish({ type: "providers.changed" }),
  });
  // No real CLI in tests: quotas only come from what turns report.
  const usage = new UsageService(store, settings, providers, {});
  const turns = new TurnRunner(store, providers, bus, {
    dataDir: dir,
    learn: {
      resolution: (providerId, alias, full) => settings.recordResolution(providerId, alias, full),
      models: (providerId, models) => settings.recordOfferedModels(providerId, models),
      efforts: (providerId, model, efforts) => settings.recordEfforts(providerId, model, efforts),
      quota: (providerId, quota) => settings.recordQuota(providerId, quota),
    },
  });
  const terminals = new TerminalManager(bus);
  const threads = new ThreadService({ store, providers, turns, terminals, bus, settings, dataDir: dir });
  const compare = new CompareService({ store, turns, threads, bus });
  const mcp = new McpManager(store, bus, "test");
  const bakus = new BakuService({ store, data: new BakuStore(db), providers, settings, threads, turns, bus, dataDir: dir, remote: false });
  const artifacts = new ArtifactService({ db, turns, bus });
  const info = {
    name: "yume-daemon" as const,
    version: "test",
    mode: "local" as const,
    platform: "linux",
    hostname: "test",
    homeDir: dir,
    dataDir: dir,
    mcpUrl: "",
    port: 0,
    publicMcpUrl: null,
  };
  server = await startServer({ config, info, store, providers, turns, threads, compare, terminals, mcp, bus, settings, usage, bakus, artifacts, looker: new Looker(), t3: new T3ImportService({ store, providers, settings, threads, turns, bus, dataDir: dir, home: join(dir, "t3") }), devices: new DeviceService({ db, bus, token: config.token, hostname: "test" }), tunnel: new TunnelService({ bus, dataDir: dir, installed: () => false }) });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  url = `ws://127.0.0.1:${port}/ws`;
  mcpUrl = `http://127.0.0.1:${port}/mcp`;

  // Small git repo for worktrees and the Git panel.
  repo = join(dir, "repo");
  mkdirSync(repo);
  const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
});

/** Agent that takes a while to stop once interrupted, like a CLI shutting down: keeps a project removal waiting. */
const slowStop: ProviderAdapter = {
  descriptor: {
    id: "slow-stop",
    label: "Slow stop (test)",
    command: null,
    models: [{ id: "slow", label: "Slow" }],
    defaultModel: "slow",
    capabilities: { resume: false, mcp: false, interactiveApproval: false, images: false },
  },
  detect: async () => ({ state: "ready", version: "test" }),
  runTurn: (ctx) =>
    new Promise<void>((resolve) => {
      ctx.emit({ type: "session", sessionId: `slow-${ctx.threadId}` });
      ctx.signal.addEventListener("abort", () => setTimeout(resolve, 400), { once: true });
    }),
};

afterAll(async () => {
  vi.unstubAllEnvs();
  server?.close();
  sqlite?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** A fresh git repo with one commit, and a git runner in it. */
function newRepo(prefix: string) {
  const folder = mkdtempSync(join(dir, prefix));
  const g = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  writeFileSync(join(folder, "a.txt"), "a\n");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
  /** Nothing left by Yume: no yume/* branch, no worktree but the main one. */
  const clean = () => g("branch", "--list", "yume/*").trim() === "" && (g("worktree", "list", "--porcelain").match(/^worktree /gm) ?? []).length === 1;
  return { folder, g, clean };
}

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
  it("rejects a bad token", async () => {
    const c = connect("mauvais");
    await expect(c.ready).rejects.toThrow("closed 4401");
  });

  it("survives a client that breaks the protocol", async () => {
    const headers = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": Buffer.alloc(16).toString("base64") };
    await new Promise<void>((resolve, reject) => {
      get(url.replace("ws:", "http:"), { headers })
        .on("upgrade", (_res, socket) => {
          // The daemon answers with a close frame.
          socket.once("data", () => resolve(void socket.destroy()));
          socket.write(Buffer.alloc(8, 0xff));
        })
        .on("error", reject);
    });
    const c = connect();
    await c.ready;
    expect(await c.call("projects.list")).toEqual([]);
    c.ws.close();
  });

  it("makes a token when the one of the environment is empty", () => {
    for (const YUME_TOKEN of ["", "  "]) {
      const { token } = loadConfig(["--data-dir", mkdtempSync(join(dir, "token-"))], { YUME_TOKEN } as NodeJS.ProcessEnv);
      expect(token.length).toBeGreaterThanOrEqual(32);
    }
    expect(() => loadConfig(["--data-dir", dir], { YUME_TOKEN: "short" } as NodeJS.ProcessEnv)).toThrow("too short");
  });

  it("closes the connection of a client that sends anything else than a frame", async () => {
    for (const frame of ["null", "5", "{}", JSON.stringify({ t: "auth", protocol: PROTOCOL_VERSION })]) {
      const ws = new WebSocket(url);
      const closed = new Promise<number>((resolve) => ws.on("close", resolve));
      ws.on("open", () => ws.send(frame));
      expect(await closed).toBe(4401);
    }
    const c = connect();
    await c.ready;
    c.ws.close();
  });

  it("proves that it knows the token, and takes a proof for it", async () => {
    const signIn = (token: string) =>
      new Promise<ServerFrame | number>((resolve) => {
        const ws = new WebSocket(url);
        ws.on("open", () => ws.send(JSON.stringify({ t: "challenge", nonce: "mine" })));
        ws.on("close", resolve);
        ws.on("message", async (raw) => {
          const frame = JSON.parse(String(raw)) as ServerFrame;
          if (frame.t !== "proof") return resolve(frame), ws.close();
          expect(frame.proof).toBe(await proofOf(TOKEN, "daemon:mine"));
          ws.send(JSON.stringify({ t: "auth", proof: await proofOf(token, `client:mine:${frame.nonce}`), client: "test", protocol: PROTOCOL_VERSION }));
        });
      });
    expect(await signIn(TOKEN)).toMatchObject({ t: "hello" });
    expect(await signIn("x".repeat(43))).toBe(4401);
    const health = (query: string) => fetch(`${url.replace("ws:", "http:").replace("/ws", "/health")}${query}`).then((r) => r.json());
    expect(await health("?nonce=abc")).toMatchObject({ name: "yume-daemon", proof: await proofOf(TOKEN, "health:abc") });
    expect(await health("")).not.toHaveProperty("proof");
  });

  it("refuses an address it cannot read, and goes on", async () => {
    const { port } = new URL(url);
    const status = (headers = {}) =>
      new Promise<number | undefined>((resolve, reject) => {
        get({ port, host: "127.0.0.1", path: "//", headers }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on("error", reject);
      });
    expect(await status()).toBe(400);
    expect(await status({ connection: "Upgrade", upgrade: "websocket" })).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
  });

  it("takes as many large files as the composer lets in", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Large files", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud" });
    const file = Buffer.alloc(10 * 1024 * 1024).toString("base64");
    const attachments = Array.from({ length: 10 }, (_, i) => ({ name: `${i}.bin`, mime: "application/octet-stream", dataBase64: file }));
    await c.call("threads.send", { threadId: thread.id, text: "Read them", attachments });
    const [message] = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    expect(message!.parts.filter((p) => p.kind === "attachment")).toHaveLength(10);
    await c.call("threads.delete", { threadId: thread.id });
    c.ws.close();
  }, 20_000);

  it("plays a full turn with the demo provider and persists the result", async () => {
    const c = connect();
    await c.ready;
    const listProviders = () => c.call<{ id: string; availability: { state: string } }[]>("providers.list");
    // On a busy machine the detection outlasts the first answer.
    await vi.waitFor(async () => expect((await listProviders()).map((p) => p.availability.state)).not.toContain("checking"), 15_000);
    const providers = await listProviders();
    expect(providers.find((p) => p.id === "mock")?.availability.state).toBe("ready");
    for (const id of ["claude-code", "codex", "gemini", "cursor", "antigravity", "mistral-vibe"]) {
      expect(providers.find((p) => p.id === id)?.availability.state).toBe("missing");
    }

    const project = await c.call<{ id: string }>("projects.create", { name: "Yume", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "auto-accept-edits" });
    await c.call("threads.subscribe", { threadId: thread.id });
    await c.call("threads.send", { threadId: thread.id, text: "Add a night mode" });

    await waitFor(() => c.events.some((e) => e.type === "turn.completed"), 10_000);

    let live: Message[] = [];
    for (const e of c.events) live = applyMessageEvent(live, e as never);
    const stored = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    expect(stored).toHaveLength(2);
    expect(stored[1]!.state).toBe("complete");
    const tools = stored[1]!.parts.filter((p) => p.kind === "tool");
    expect(tools.map((t) => t.category)).toEqual(["read", "command", "edit"]);
    expect(tools[2]!.diff).toContain("+bus.publish");
    // What the UI rebuilds from the stream matches what is persisted.
    expect(live.map((m) => m.parts)).toEqual(stored.map((m) => m.parts));

    const threads = await c.call<{ title: string; status: string }[]>("threads.list", { projectId: project.id });
    expect(threads[0]).toMatchObject({ title: "Add a night mode", status: "idle" });
    c.ws.close();
  }, 20_000);

  it("gives a thread opened mid turn everything streamed so far", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Mid turn", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "auto-accept-edits" });
    await c.call("threads.subscribe", { threadId: thread.id });
    await c.call("threads.send", { threadId: thread.id, text: "Explain the panels" });
    const streamed = () => c.events.map((e) => (e.type === "message.delta" && e.kind === "text" ? e.text : "")).join("");
    await waitFor(() => streamed().length > 80, 10_000);

    const before = streamed();
    const [, reply] = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    const text = reply!.parts.map((p) => (p.kind === "text" ? p.text : "")).join("");
    expect(text.slice(0, before.length)).toBe(before);
    c.ws.close();
  });

  it("waits for user approval in approval mode and stores attachments", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Approval", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", {
      projectId: project.id,
      providerId: "mock",
      model: "cloud",
      mode: "approval-required",
    });
    await c.call("threads.subscribe", { threadId: thread.id });
    const attachment = { name: "note été.txt", mime: "text/plain", dataBase64: Buffer.from("goodbye").toString("base64") };
    await c.call("threads.send", { threadId: thread.id, text: "Make the change", attachments: [attachment] });

    await waitFor(() => c.events.some((e) => e.type === "message.part" && e.part.kind === "approval" && e.part.status === "pending"), 5000);
    const pending = c.events.find((e) => e.type === "message.part" && e.part.kind === "approval");
    const requestId = pending?.type === "message.part" && pending.part.kind === "approval" ? pending.part.requestId : "";
    expect(await c.call<{ ok: boolean }>("approvals.respond", { threadId: thread.id, requestId, decision: "deny" })).toEqual({ ok: true });
    await waitFor(() => c.events.some((e) => e.type === "turn.completed"), 10_000);

    const stored = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    const att = stored[0]!.parts.find((p) => p.kind === "attachment");
    expect(att).toMatchObject({ name: "note été.txt", mime: "text/plain", size: 7 });
    expect(att?.kind === "attachment" && readFileSync(att.path, "utf8")).toBe("goodbye");
    // The app reads it back by its place in the thread's folder, and nothing outside it.
    const file = att?.kind === "attachment" ? relative(join(dir, "attachments", thread.id), att.path) : "";
    expect(basename(file)).toBe("note été.txt");
    expect(await c.call("attachments.read", { threadId: thread.id, file })).toMatchObject({ kind: "text", content: "goodbye" });
    await expect(c.call("attachments.read", { threadId: thread.id, file: "../../yume.sqlite" })).rejects.toThrow();
    expect(stored[1]!.parts.find((p) => p.kind === "approval")).toMatchObject({ status: "denied" });
    expect(stored[1]!.parts.find((p) => p.kind === "tool" && p.category === "edit")).toMatchObject({ status: "error" });
    c.ws.close();
  });

  it("sends the files of an earlier message again", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Again", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "comet" });
    await c.call("threads.subscribe", { threadId: thread.id });
    const attachment = { name: "sketch.txt", mime: "text/plain", dataBase64: Buffer.from("a moon").toString("base64") };
    await c.call("threads.send", { threadId: thread.id, text: "Draw this", attachments: [attachment] });
    await waitFor(() => c.events.some((e) => e.type === "turn.failed"), 10_000);

    const [asked] = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    await c.call("threads.send", { threadId: thread.id, text: "Draw this", filesOf: asked!.id });
    const messages = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    const file = messages.filter((m) => m.role === "user")[1]!.parts.find((p) => p.kind === "attachment");
    expect(file).toMatchObject({ name: "sketch.txt", mime: "text/plain", size: 6 });
    expect(file?.kind === "attachment" && readFileSync(file.path, "utf8")).toBe("a moon");
    c.ws.close();
  });

  it("tells every client which requests wait, whatever thread it follows", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Elsewhere", path: dir });
    const ask = async () => {
      const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "approval-required" });
      await c.call("threads.send", { threadId: thread.id, text: "Make the change" });
      const waiting = () => c.events.flatMap((e) => (e.type === "thread.approvals" && e.threadId === thread.id ? [e.approvals] : []));
      await waitFor(() => waiting().length > 0, 5000);
      return { threadId: thread.id, waiting, request: waiting()[0]![0]! };
    };
    const answered = await ask();
    const interrupted = await ask();

    // A client that connects now gets the same requests, oldest first.
    const late = connect();
    await late.ready;
    expect(await late.call("approvals.list")).toEqual([answered.request, interrupted.request]);

    await late.call("approvals.respond", { threadId: answered.threadId, requestId: answered.request.requestId, decision: "deny" });
    await waitFor(() => answered.waiting().length === 2, 5000);
    await c.call("threads.interrupt", { threadId: interrupted.threadId });
    await waitFor(() => interrupted.waiting().length === 2, 5000);
    expect([answered.waiting()[1], interrupted.waiting()[1]]).toEqual([[], []]);
    expect(await late.call("approvals.list")).toEqual([]);
    await waitFor(() => c.events.some((e) => e.type === "thread.updated" && e.thread.id === answered.threadId && e.thread.status === "idle"), 10_000);
    // The messages themselves stay with those who follow the thread.
    expect(c.events.some((e) => e.type === "message.part")).toBe(false);
    late.ws.close();
    c.ws.close();
  }, 20_000);

  it("remembers 'Allow for this thread' per tool and sums the thread usage", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Remember", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "approval-required" });
    await c.call("threads.subscribe", { threadId: thread.id });
    const pendingCards = () =>
      c.events.filter((e) => e.type === "message.part" && e.threadId === thread.id && e.part.kind === "approval" && e.part.status === "pending");

    await c.call("threads.send", { threadId: thread.id, text: "First change" });
    await waitFor(() => pendingCards().length === 1, 5000);
    const first = pendingCards()[0];
    const requestId = first?.type === "message.part" && first.part.kind === "approval" ? first.part.requestId : "";
    expect(await c.call("approvals.respond", { threadId: thread.id, requestId, decision: "allow", remember: true })).toEqual({ ok: true });
    await waitFor(() => c.events.filter((e) => e.type === "turn.completed" && e.threadId === thread.id).length === 1, 10_000);

    // Same tool again: no card, the edit goes through.
    await c.call("threads.send", { threadId: thread.id, text: "Second change" });
    await waitFor(() => c.events.filter((e) => e.type === "turn.completed" && e.threadId === thread.id).length === 2, 10_000);
    expect(pendingCards()).toHaveLength(1);
    const stored = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    const turnStats = stored[3]!.turnStats!;
    expect(turnStats.durationMs).toBeGreaterThan(turnStats.waitMs!);
    expect(turnStats.waitMs).toBeGreaterThan(0);
    expect(turnStats.averageTps).toBeCloseTo(164000 / (turnStats.durationMs - turnStats.waitMs!));
    expect(c.events).toContainEqual(expect.objectContaining({ type: "message.completed", messageId: stored[3]!.id, turnStats }));
    const lastEdit = stored[3]!.parts.find((p) => p.kind === "tool" && p.category === "edit");
    expect(lastEdit).toMatchObject({ status: "done" });

    const usage = await c.call<{ turns: number; inputTokens: number; outputTokens: number; costUsd: number | null }>("threads.usage", { threadId: thread.id });
    expect(usage).toMatchObject({ turns: 2, inputTokens: 1624, outputTokens: 328 });

    expect(await c.call("approvals.allowed", { threadId: thread.id })).toEqual(["Edit"]);
    await c.call("approvals.askAgain", { threadId: thread.id });
    expect(await c.call("approvals.allowed", { threadId: thread.id })).toEqual([]);
    await c.call("threads.send", { threadId: thread.id, text: "Third change" });
    await waitFor(() => pendingCards().length === 2, 5000);
    await c.call("threads.interrupt", { threadId: thread.id });
    c.ws.close();
  }, 30_000);

  it("isolates a thread in a git worktree and exposes status and diff", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Repo", path: repo });
    const thread = await c.call<{ id: string; cwd: string; worktree: { branch: string; path: string; baseRef: string } }>("threads.create", {
      projectId: project.id,
      providerId: "mock",
      title: "Night mode",
      workspace: "worktree",
    });
    expect(thread.worktree.branch).toMatch(/^yume\/night-mode-/);
    expect(thread.worktree.baseRef).toBe("main");
    expect(thread.cwd).toBe(thread.worktree.path);
    expect(existsSync(join(thread.cwd, "a.txt"))).toBe(true);

    writeFileSync(join(thread.cwd, "a.txt"), "one\n2\nthree\n");
    writeFileSync(join(thread.cwd, "new.md"), "# New\n");
    const status = await c.call<{ branch: string; files: { path: string; status: string; additions: number; deletions: number }[] }>("git.status", {
      threadId: thread.id,
    });
    expect(status.branch).toBe(thread.worktree.branch);
    expect(status.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "a.txt", status: "modified", additions: 2, deletions: 1 }),
        expect.objectContaining({ path: "new.md", status: "untracked", additions: 1 }),
      ]),
    );
    const diff = await c.call<{ diff: string }>("git.diff", { threadId: thread.id, path: "a.txt" });
    expect(diff.diff).toContain("-two");
    expect(diff.diff).toContain("+three");
    const untracked = await c.call<{ diff: string }>("git.diff", { threadId: thread.id, path: "new.md" });
    expect(untracked.diff).toContain("+# New");

    // The main repo did not move.
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\ntwo\n");

    const settled = await c.call<{ archivedAt: number | null }>("threads.settle", { threadId: thread.id, removeWorktree: true });
    expect(settled.archivedAt).toBeTypeOf("number");
    expect(existsSync(thread.worktree.path)).toBe(false);
    // What was not committed is on the branch.
    const saved = execFileSync("git", ["show", "--name-only", "--format=", thread.worktree.branch], { cwd: repo, encoding: "utf8" });
    expect(saved.trim().split("\n")).toEqual(["a.txt", "new.md"]);
    const visible = await c.call<{ id: string }[]>("threads.list", { projectId: project.id });
    expect(visible.find((t) => t.id === thread.id)).toBeUndefined();
    const all = await c.call<{ id: string }[]>("threads.list", { projectId: project.id, includeArchived: true });
    expect(all.find((t) => t.id === thread.id)).toBeDefined();

    // Reopened, it gets its worktree back instead of the project folder.
    const reopened = await c.call<{ archivedAt: number | null; cwd: string }>("threads.update", { threadId: thread.id, archived: false });
    expect(reopened).toMatchObject({ archivedAt: null, cwd: thread.worktree.path });
    expect((await c.call<{ branch: string }>("git.status", { threadId: thread.id })).branch).toBe(thread.worktree.branch);

    // Deleted by hand, it comes back for the next message.
    rmSync(thread.worktree.path, { recursive: true });
    expect(await c.call("git.status", { threadId: thread.id })).toMatchObject({ isRepo: false, missing: true });
    await c.call("threads.send", { threadId: thread.id, text: "Go on" });
    expect(existsSync(join(thread.worktree.path, "new.md"))).toBe(true);
    await c.call("threads.interrupt", { threadId: thread.id });
    c.ws.close();
  });

  it("keeps the date of a thread's last activity when it is renamed, archived or reopened", async () => {
    const c = connect();
    await c.ready;
    const thread = await c.call<{ id: string; updatedAt: number }>("threads.create", { providerId: "mock" });
    await new Promise((r) => setTimeout(r, 20));
    const { id: threadId, updatedAt } = thread;
    expect(await c.call("threads.update", { threadId, title: "Renamed" })).toMatchObject({ title: "Renamed", updatedAt });
    expect(await c.call("threads.settle", { threadId, removeWorktree: false })).toMatchObject({ archivedAt: expect.any(Number), updatedAt });
    expect(await c.call("threads.update", { threadId, archived: false })).toMatchObject({ archivedAt: null, updatedAt });
    c.ws.close();
  });

  it("opens a built-in terminal in the thread's folder", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Terminal", path: repo });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock" });
    await c.call("threads.subscribe", { threadId: thread.id });
    const term = await c.call<TerminalSession>("terminal.open", { threadId: thread.id, cols: 80, rows: 24 });
    expect(term.cwd).toBe(repo);
    expect(term.windowsBuild !== undefined).toBe(process.platform === "win32" && term.backend === "pty");
    await c.call("terminal.input", { terminalId: term.terminalId, data: "echo yume-$((40+2))\r" });
    const output = () =>
      c.events
        .filter((e) => e.type === "terminal.data")
        .map((e) => (e.type === "terminal.data" ? e.data : ""))
        .join("");
    await waitFor(() => output().includes("yume-42"), 8000);
    // Reopening: same session, history kept.
    const again = await c.call<{ terminalId: string; backlog: string }>("terminal.open", { threadId: thread.id, cols: 100, rows: 30 });
    expect(again.terminalId).toBe(term.terminalId);
    expect(again.backlog).toContain("yume-42");
    await c.call("terminal.close", { terminalId: term.terminalId });
    await waitFor(() => c.events.some((e) => e.type === "terminal.exit"), 3000);
    c.ws.close();
  });
});

describe("v0.2: threads without a project, settings, usage", () => {
  it("starts a thread without a project in the scratch folder, which follows the setting", async () => {
    const c = connect();
    await c.ready;
    const settings = await c.call<{ scratchDir: string | null; defaultMode: string }>("settings.get");
    expect(settings).toMatchObject({ scratchDir: null, enabledProviders: null, defaultMode: "approval-required" });

    const scratch = join(dir, "scratch");
    mkdirSync(scratch);
    await expect(c.call("settings.update", { scratchDir: join(dir, "nope") })).rejects.toThrow("Folder not found");
    await c.call("settings.update", { scratchDir: scratch, defaultMode: "approval-required" });
    expect(c.events.some((e) => e.type === "settings.updated")).toBe(true);

    const thread = await c.call<{ id: string; cwd: string; projectId: string; mode: string }>("threads.create", { providerId: "mock" });
    expect(thread.cwd).toBe(scratch);
    expect(thread.mode).toBe("approval-required");
    const projects = await c.call<{ id: string; scratch: boolean; path: string }[]>("projects.list");
    const own = projects.filter((p) => p.scratch);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ id: thread.projectId, path: scratch });
    await expect(c.call("threads.create", { providerId: "mock", workspace: "worktree" })).rejects.toThrow("No worktree");

    // A second thread reuses the same built-in project; back to the home folder when reset.
    const again = await c.call<{ projectId: string }>("threads.create", { providerId: "mock" });
    expect(again.projectId).toBe(thread.projectId);
    await c.call("settings.update", { scratchDir: null, defaultMode: "auto-accept-edits" });
    const moved = (await c.call<{ id: string; path: string }[]>("projects.list")).find((p) => p.id === thread.projectId);
    expect(moved?.path).toBe(homedir());
    c.ws.close();
  });

  it("keeps a reasoning effort per thread, from the default effort setting", async () => {
    const c = connect();
    await c.ready;
    const providers = await c.call<{ id: string; models: { id: string; efforts?: string[] }[] }[]>("providers.list");
    const mock = providers.find((p) => p.id === "mock");
    expect(mock?.models.find((m) => m.id === "moon")?.efforts).toEqual(["low", "medium", "high"]);
    expect(mock?.models.find((m) => m.id === "cloud")?.efforts).toBeUndefined();
    expect(providers.find((p) => p.id === "claude-code")?.models.every((m) => m.efforts?.includes("max"))).toBe(true);

    expect(await c.call("settings.get")).toMatchObject({ defaultEffort: null });
    await c.call("settings.update", { defaultEffort: "high" });
    const fromDefault = await c.call<{ id: string; effort: string | null }>("threads.create", { providerId: "mock" });
    expect(fromDefault.effort).toBe("high");
    const auto = await c.call<{ effort: string | null }>("threads.create", { providerId: "mock", effort: null });
    expect(auto.effort).toBeNull();
    const updated = await c.call<{ effort: string | null }>("threads.update", { threadId: fromDefault.id, effort: "low" });
    expect(updated.effort).toBe("low");
    await expect(c.call("threads.update", { threadId: fromDefault.id, effort: "Low; rm" })).rejects.toThrow();
    await c.call("settings.update", { defaultEffort: null });
    c.ws.close();
  });

  it("keeps the saved prompts and shares them with the other clients", async () => {
    const c = connect();
    const other = connect();
    await Promise.all([c.ready, other.ready]);
    expect(await c.call("settings.get")).toMatchObject({ prompts: [] });
    const prompts = [{ id: "p1", name: "Revue de code", text: "Relis la branche.\n\nLes bugs d'abord." }];
    expect(await c.call("settings.update", { prompts })).toMatchObject({ prompts });
    await waitFor(() => other.events.some((e) => e.type === "settings.updated" && e.settings.prompts.length === 1), 5000);
    // Another setting leaves them alone.
    expect(await other.call("settings.update", { shareContext: true })).toMatchObject({ prompts });

    expect(await c.call("settings.update", { prompts: [{ ...prompts[0], name: "  Revue  " }] })).toMatchObject({ prompts: [{ name: "Revue" }] });
    await expect(c.call("settings.update", { prompts: [{ ...prompts[0], name: "  " }] })).rejects.toThrow();
    await expect(c.call("settings.update", { prompts: [{ ...prompts[0], text: "" }] })).rejects.toThrow();
    await c.call("settings.update", { prompts: [] });
    other.ws.close();
    c.ws.close();
  });

  it("hides disabled providers from the pickers and counts local usage per provider", async () => {
    const c = connect();
    await c.ready;
    await c.call("settings.update", { enabledProviders: ["mock", "codex"] });
    const providers = await c.call<{ id: string; enabled: boolean }[]>("providers.list");
    expect(providers.find((p) => p.id === "mock")?.enabled).toBe(true);
    expect(providers.find((p) => p.id === "gemini")?.enabled).toBe(false);
    await c.call("settings.update", { enabledProviders: null });

    const before = await c.call<{ providerId: string }[]>("usage.list");
    expect(before.map((u) => u.providerId)).toEqual(["claude-code", "codex", "gemini", "cursor", "antigravity", "mistral-vibe"]);
    const gemini = (before as { providerId: string; status: string; quota: unknown }[]).find((u) => u.providerId === "gemini");
    expect(gemini?.quota).toBeNull();
    expect(gemini?.status).toMatch(/unsupported|missing/);

    const thread = await c.call<{ id: string }>("threads.create", { providerId: "mock", mode: "auto-accept-edits" });
    await c.call("threads.subscribe", { threadId: thread.id });
    await c.call("threads.send", { threadId: thread.id, text: "hello" });
    await waitFor(() => c.events.some((e) => e.type === "turn.completed" && e.threadId === thread.id), 10_000);
    const local = store.usageSince("mock", Date.now() - 60_000);
    expect(local.turns).toBeGreaterThanOrEqual(1);
    c.ws.close();
  });
});

describe("Yume MCP server", () => {
  it("rejects a request without a token", async () => {
    const res = await fetch(mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
  });

  it("lets an external assistant start a thread and read the reply", async () => {
    const client = new Client({ name: "external-assistant", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_projects", "list_threads", "create_thread", "send_message", "read_thread", "interrupt_thread"]),
    );
    const parse = (r: Awaited<ReturnType<typeof client.callTool>>) => JSON.parse((r.content as { text: string }[])[0]!.text);

    const projects = parse(await client.callTool({ name: "list_projects", arguments: {} })) as { id: string; path: string }[];
    const project = projects.find((p) => p.path === dir)!;
    const { thread } = parse(await client.callTool({ name: "create_thread", arguments: { projectId: project.id, providerId: "mock", model: "cloud" } }));
    const sent = parse(await client.callTool({ name: "send_message", arguments: { threadId: thread.id, text: "Summarize the project" } }));
    expect(sent.status).toBe("idle");
    expect(sent.reply).toContain("Summarize the project");
    const read = parse(await client.callTool({ name: "read_thread", arguments: { threadId: thread.id } }));
    expect(read.messages).toHaveLength(2);
    await client.close();
  });

  it("covers remote control: queue, steering, waiting, pagination, activity, approvals, settling", async () => {
    const client = new Client({ name: "external-assistant", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "add_project",
        "list_providers",
        "get_thread",
        "wait_for_thread",
        "get_thread_activity",
        "get_thread_changes",
        "update_thread",
        "remove_queued_message",
        "send_queued_now",
        "settle_thread",
        "reopen_thread",
        "list_approvals",
        "respond_approval",
      ]),
    );
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      const body = (r.content as { text: string }[])[0]!.text;
      if (r.isError) throw new Error(body);
      return JSON.parse(body);
    };

    const added = await call("add_project", { path: repo, name: "Repo" });
    const providers = await call("list_providers", {});
    expect(providers.providers.find((p: { id: string }) => p.id === "mock").capabilities.interactiveApproval).toBe(true);

    // First turn started on creation, second message queued while it runs.
    const created = await call("create_thread", {
      projectId: added.id,
      providerId: "mock",
      message: "First",
      attachments: [{ path: join(repo, "a.txt") }],
    });
    expect(created.sent.status).toBe("started");
    const threadId = created.thread.id as string;
    const queued = await call("send_message", { threadId, text: "Second", delivery: "queue", wait: false });
    expect(queued.sent).toMatchObject({ status: "queued", position: 1 });
    expect(queued.queue).toHaveLength(1);
    const done = await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    expect(done).toMatchObject({ status: "idle", stoppedBecause: "idle", queue: [] });
    expect(done.reply).toContain("Second");

    // Message pagination: 2 turns = 4 messages.
    const last = await call("read_thread", { threadId, limit: 2 });
    expect(last.total).toBe(4);
    expect(last.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    const first = await call("read_thread", { threadId, limit: 2, before: last.olderCursor, detail: "full" });
    expect(first.messages[0].parts.some((p: { kind: string; name?: string }) => p.kind === "attachment" && p.name === "a.txt")).toBe(true);
    const newer = await call("read_thread", { threadId, after: first.messages[1].id, limit: 10 });
    expect(newer.messages).toHaveLength(2);

    // Paginated activity: read, command, edit on each turn.
    const page = await call("get_thread_activity", { threadId, limit: 4 });
    expect(page.total).toBe(6);
    expect(page.items.map((i: { category: string }) => i.category).slice(0, 3)).toEqual(["read", "command", "edit"]);
    const rest = await call("get_thread_activity", { threadId, limit: 4, cursor: page.nextCursor });
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();

    // Steering: the current turn stops and restarts with the new message.
    await call("send_message", { threadId, text: "Long turn", wait: false });
    const steered = await call("send_message", { threadId, text: "Change course", delivery: "steer", timeoutSeconds: 30 });
    expect(steered.status).toBe("idle");
    expect(steered.reply).toContain("Change course");
    const history = await call("read_thread", { threadId, limit: 4 });
    expect(history.messages[1].text).toContain("Steered");

    // "Send now" for a queued message: it jumps ahead and steers the turn.
    await call("send_message", { threadId, text: "Long turn again", wait: false });
    await call("send_message", { threadId, text: "Later", delivery: "queue", wait: false });
    const urgent = await call("send_message", { threadId, text: "Urgent", delivery: "queue", wait: false });
    expect(urgent.queue.map((q: { text: string }) => q.text)).toEqual(["Later", "Urgent"]);
    const promoted = await call("send_queued_now", { threadId, queueId: urgent.sent.queueId });
    expect(promoted.promoted).toBe(true);
    await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    const order = await call("read_thread", { threadId, limit: 6 });
    expect(order.messages.filter((m: { role: string }) => m.role === "user").map((m: { text: string }) => m.text)).toEqual(["Long turn again", "Urgent", "Later"]);

    // Remote approvals.
    await call("update_thread", { threadId, mode: "approval-required", title: "Remote controlled" });
    await call("send_message", { threadId, text: "Edit a.txt", wait: false });
    const waiting = await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    expect(waiting.status).toBe("waiting_approval");
    const [approval] = await call("list_approvals", { threadId });
    expect(approval.requestId).toBe(waiting.pendingApprovals[0].requestId);
    await call("respond_approval", { threadId, requestId: approval.requestId, decision: "allow" });
    expect((await call("wait_for_thread", { threadId, timeoutSeconds: 30 })).status).toBe("idle");

    const listed = await call("list_threads", { projectId: added.id, query: "remote" });
    expect(listed.threads.map((t: { id: string }) => t.id)).toEqual([threadId]);
    const settled = await call("settle_thread", { threadId });
    expect(settled.archived).toBe(true);
    const open = await call("list_threads", { projectId: added.id });
    expect(open.threads.map((t: { id: string }) => t.id)).not.toContain(threadId);
    expect((await call("reopen_thread", { threadId })).archived).toBe(false);
    await client.close();
  }, 60_000);
});

describe("v0.2.2: renaming and removing a project", () => {
  it("takes a folder as people type it, and refuses one that does not exist", async () => {
    const c = connect();
    await c.ready;
    const add = (path: string) => c.call<{ path: string }>("projects.create", { name: "Typed", path });
    expect((await add("~")).path).toBe(homedir());
    // Windows "Copy as path" adds quotes; a trailing separator is common too.
    expect((await add(`"${repo}"`)).path).toBe(repo);
    expect((await add(` ${repo}/ `)).path).toBe(repo);
    await expect(add(join(dir, "nope"))).rejects.toThrow("Folder not found");
    await expect(add(join(repo, "a.txt"))).rejects.toThrow("Folder not found");
    await expect(add("projects/app")).rejects.toThrow("absolute path");
    c.ws.close();
  });

  it("keeps one project per folder", async () => {
    const c = connect();
    await c.ready;
    const folder = mkdtempSync(join(dir, "once-"));
    const first = await c.call<{ id: string }>("projects.create", { name: "First", path: folder });
    expect(await c.call("projects.create", { name: "Again", path: `${folder}/` })).toMatchObject({ id: first.id, name: "First" });
    c.ws.close();
  });

  it("renames a project, and removing it forgets it in Yume without deleting anything on disk", async () => {
    const c = connect();
    await c.ready;
    // A real folder with files, a git repo and a worktree thread: everything must survive the removal.
    const folder = join(dir, "keep-me");
    mkdirSync(join(folder, "src"), { recursive: true });
    writeFileSync(join(folder, "src", "main.ts"), "export const keep = true;\n");
    const g = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "ignore" });
    g("init", "-q", "-b", "main");
    g("add", ".");
    g("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "init");

    const project = await c.call<{ id: string; name: string }>("projects.create", { name: "Keep", path: folder });
    const renamed = await c.call<{ id: string; name: string; path: string }>("projects.update", { projectId: project.id, name: "Kept" });
    expect(renamed).toMatchObject({ id: project.id, name: "Kept", path: folder });
    expect(c.events.some((e) => e.type === "project.updated" && e.project.name === "Kept")).toBe(true);

    const isolated = await c.call<{ id: string; cwd: string }>("threads.create", { projectId: project.id, providerId: "mock", title: "Isolated", workspace: "worktree" });
    const chat = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "auto-accept-edits" });
    await c.call("threads.subscribe", { threadId: chat.id });
    const attachment = { name: "spec.txt", mime: "text/plain", dataBase64: Buffer.from("spec").toString("base64") };
    await c.call("threads.send", { threadId: chat.id, text: "Read the spec", attachments: [attachment] });
    await waitFor(() => c.events.some((e) => e.type === "turn.completed" && e.threadId === chat.id), 10_000);
    const sent = await c.call<Message[]>("threads.messages", { threadId: chat.id });
    const stored = sent[0]!.parts.find((p) => p.kind === "attachment");
    const attachmentPath = stored?.kind === "attachment" ? stored.path : "";
    expect(existsSync(attachmentPath)).toBe(true);

    expect(await c.call("projects.delete", { projectId: project.id })).toEqual({ ok: true });
    expect(c.events.some((e) => e.type === "project.deleted" && e.projectId === project.id)).toBe(true);
    expect((await c.call<{ id: string }[]>("projects.list")).some((p) => p.id === project.id)).toBe(false);
    expect(await c.call<unknown[]>("threads.list", { projectId: project.id, includeArchived: true })).toEqual([]);

    expect(readFileSync(join(folder, "src", "main.ts"), "utf8")).toBe("export const keep = true;\n");
    expect(existsSync(join(folder, ".git"))).toBe(true);
    expect(existsSync(join(isolated.cwd, "src", "main.ts"))).toBe(true);
    expect(readFileSync(attachmentPath, "utf8")).toBe("spec");
    c.ws.close();
  });

  it("refuses to rename or remove the built-in project of threads without a project", async () => {
    const c = connect();
    await c.ready;
    const thread = await c.call<{ projectId: string }>("threads.create", { providerId: "mock" });
    await expect(c.call("projects.delete", { projectId: thread.projectId })).rejects.toThrow("cannot be removed");
    await expect(c.call("projects.update", { projectId: thread.projectId, name: "Other" })).rejects.toThrow("cannot be renamed");
    await expect(c.call("projects.delete", { projectId: "prj_missing" })).rejects.toThrow("not_found");
    c.ws.close();
  });

  it("refuses new work on a project being removed, without crashing the daemon", async () => {
    // Registered here only: the provider lists checked by earlier tests stay as they are.
    registry.register(slowStop);
    const c = connect();
    await c.ready;
    const folder = mkdtempSync(join(dir, "removing-"));
    const project = await c.call<{ id: string }>("projects.create", { name: "Removing", path: folder });
    const busy = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "slow-stop" });
    const idle = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud" });
    await c.call("threads.send", { threadId: busy.id, text: "Long task" });

    // The removal waits for the busy agent to stop: everything sent meanwhile is refused cleanly.
    const removal = c.call("projects.delete", { projectId: project.id });
    await expect(c.call("threads.send", { threadId: idle.id, text: "Sneaky" })).rejects.toThrow(/conflict.*being removed/);
    await expect(c.call("threads.send", { threadId: busy.id, text: "Later", delivery: "queue" })).rejects.toThrow(/conflict.*being removed/);
    await expect(c.call("threads.create", { projectId: project.id, providerId: "mock" })).rejects.toThrow(/conflict.*being removed/);
    await expect(c.call("projects.delete", { projectId: project.id })).rejects.toThrow(/conflict.*being removed/);
    await expect(c.call("projects.update", { projectId: project.id, name: "Renamed" })).rejects.toThrow(/conflict.*being removed/);

    expect(await removal).toEqual({ ok: true });
    expect(await c.call<unknown[]>("threads.list", { projectId: project.id, includeArchived: true })).toEqual([]);
    await expect(c.call("threads.send", { threadId: idle.id, text: "After" })).rejects.toThrow("not_found");
    // No stray turn writing to deleted rows: the daemon still answers.
    await new Promise((r) => setTimeout(r, 300));
    expect((await c.call<{ name: string }>("daemon.info")).name).toBe("yume-daemon");
    c.ws.close();
  });

  it("drops the worktree and branch of a thread created while its project is being removed", async () => {
    const c = connect();
    await c.ready;
    const { folder, clean } = newRepo("racing-");
    const project = await c.call<{ id: string }>("projects.create", { name: "Racing", path: folder });

    // Same tick: the creation starts its worktree, then the removal begins before the thread is saved.
    const creation = c.call("threads.create", { projectId: project.id, providerId: "mock", title: "Late", workspace: "worktree" });
    const removal = c.call("projects.delete", { projectId: project.id });
    await expect(creation).rejects.toThrow(/conflict.*being removed/);
    expect(await removal).toEqual({ ok: true });
    expect(clean()).toBe(true);
    c.ws.close();
  });

  it("drops a new worktree and its branch when the thread cannot be saved", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Unsaved", path: repo });
    const branches = () => execFileSync("git", ["branch", "--list", "yume/*"], { cwd: repo, encoding: "utf8" });
    const worktrees = () => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" });
    const before = { branches: branches(), worktrees: worktrees() };
    const createThread = store.createThread.bind(store);
    store.createThread = () => {
      throw new Error("database is locked");
    };
    try {
      await expect(c.call("threads.create", { projectId: project.id, providerId: "mock", title: "Unsaved", workspace: "worktree" })).rejects.toThrow("database is locked");
    } finally {
      store.createThread = createThread;
    }
    expect(branches()).toBe(before.branches);
    expect(worktrees()).toBe(before.worktrees);
    c.ws.close();
  });

  it("refuses a sub-agent whose parent's project is being removed, in another project", async () => {
    const c = connect();
    await c.ready;
    const parentProject = await c.call<{ id: string }>("projects.create", { name: "Parent side", path: mkdtempSync(join(dir, "parent-")) });
    const parent = await c.call<{ id: string }>("threads.create", { projectId: parentProject.id, providerId: "mock" });
    const { folder, clean } = newRepo("child-");
    const childProject = await c.call<{ id: string }>("projects.create", { name: "Child side", path: folder });

    // Same tick: the sub-agent's worktree is being made when the parent's project starts going away.
    const creation = c.call("threads.create", { projectId: childProject.id, providerId: "mock", title: "Sub", workspace: "worktree", parentThreadId: parent.id });
    const removal = c.call("projects.delete", { projectId: parentProject.id });
    await expect(creation).rejects.toThrow(/conflict.*being removed/);
    expect(await removal).toEqual({ ok: true });
    expect(await c.call<unknown[]>("threads.list", { projectId: childProject.id, includeArchived: true })).toEqual([]);
    expect(clean()).toBe(true);
    c.ws.close();
  });

  it("drops the worktree and never starts an MCP sub-agent when its parent is archived during creation", async () => {
    const c = connect();
    await c.ready;
    const { folder, clean } = newRepo("archived-parent-");
    const { id: projectId } = await c.call<{ id: string }>("projects.create", { name: "Parent", path: folder });
    const { id: threadId } = await c.call<{ id: string }>("threads.create", { projectId, providerId: "mock", title: "Parent" });
    const agent = new Client({ name: "parent", version: "1.0.0" });
    const create = git.createWorktree;
    const worktrees = vi.spyOn(git, "createWorktree").mockImplementationOnce(async (input) => {
      const made = await create(input);
      await c.call("threads.settle", { threadId });
      return made;
    });
    const run = vi.spyOn(registry.get("mock")!, "runTurn").mockResolvedValue(undefined);
    try {
      const headers = { Authorization: `Bearer ${TOKEN}`, [THREAD_HEADER]: threadId };
      await agent.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers } }));
      const start = () => agent.callTool({
        name: "create_thread",
        arguments: { projectId, providerId: "mock", title: "Sub", workspace: "worktree", message: "Start" },
      });
      const result = await start();
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("Parent thread is archived");
      expect(run).not.toHaveBeenCalled();
      expect(store.listThreads({ projectId, includeArchived: true })).toMatchObject([{ id: threadId, archivedAt: expect.any(Number) }]);
      expect(clean()).toBe(true);
      // Another request after the archive must fail before starting a checkout.
      expect((await start()).isError).toBe(true);
      expect(worktrees).toHaveBeenCalledTimes(1);
      await c.call("threads.update", { threadId, archived: false });
      expect(await c.call("threads.create", { projectId, providerId: "mock", parentThreadId: threadId })).toMatchObject({ parentThreadId: threadId });
    } finally {
      run.mockRestore();
      worktrees.mockRestore();
      await agent.close();
      c.ws.close();
    }
  });

  it("refuses a sub-agent whose parent thread was deleted while its worktree was being made", async () => {
    const c = connect();
    await c.ready;
    const { folder, clean } = newRepo("orphan-");
    const project = await c.call<{ id: string }>("projects.create", { name: "Orphan", path: folder });
    const parent = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", title: "Parent" });

    const creation = c.call("threads.create", { projectId: project.id, providerId: "mock", title: "Sub", workspace: "worktree", parentThreadId: parent.id });
    expect(await c.call("threads.delete", { threadId: parent.id })).toEqual({ ok: true });
    await expect(creation).rejects.toThrow(/not_found.*Parent thread not found/);
    expect(await c.call<unknown[]>("threads.list", { projectId: project.id, includeArchived: true })).toEqual([]);
    expect(clean()).toBe(true);
    c.ws.close();
  });

  it("saves a thread and touches its project in one transaction, or neither", async () => {
    const c = connect();
    await c.ready;
    const { folder, clean } = newRepo("touch-");
    const project = await c.call<{ id: string; updatedAt: number }>("projects.create", { name: "Touchless", path: folder });
    // The second write fails inside SQLite, after the thread row went in.
    database.run(sql.raw("CREATE TEMP TRIGGER touch_fails BEFORE UPDATE ON projects WHEN OLD.name = 'Touchless' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END"));
    try {
      await expect(c.call("threads.create", { projectId: project.id, providerId: "mock", title: "Half", workspace: "worktree" })).rejects.toThrow("disk I/O error");
    } finally {
      database.run(sql.raw("DROP TRIGGER touch_fails"));
    }
    expect(await c.call<unknown[]>("threads.list", { projectId: project.id, includeArchived: true })).toEqual([]);
    expect(clean()).toBe(true);
    c.ws.close();
  });
});

describe("failed and interrupted turns", () => {
  it("tells a client that comes later why the last turn failed", async () => {
    registry.register({
      ...slowStop,
      descriptor: { ...slowStop.descriptor, id: "always-fails", label: "Always fails (test)" },
      runTurn: () => Promise.reject(new Error("Not logged in")),
    });
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Failing", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "always-fails" });
    expect(await c.call("threads.failure", { threadId: thread.id })).toEqual({ error: null });
    await c.call("threads.send", { threadId: thread.id, text: "Hello" });
    await waitFor(() => c.events.some((e) => e.type === "thread.updated" && e.thread.id === thread.id && e.thread.status === "error"), 5000);
    expect(await c.call("threads.failure", { threadId: thread.id })).toEqual({ error: "Not logged in" });
    // Another agent takes over: the thread is fine again.
    await c.call("threads.update", { threadId: thread.id, providerId: "mock", model: "cloud", mode: "full-access" });
    await c.call("threads.send", { threadId: thread.id, text: "Hello again" });
    await waitFor(() => c.events.some((e) => e.type === "thread.updated" && e.thread.id === thread.id && e.thread.status === "idle" && e.thread.providerId === "mock"), 10_000);
    expect(await c.call("threads.failure", { threadId: thread.id })).toEqual({ error: null });
    c.ws.close();
  }, 20_000);

  it("stops the current turn even when the thread is archived through an update", async () => {
    registry.register(slowStop);
    const c = connect();
    await c.ready;
    const { id: threadId } = await c.call<{ id: string }>("threads.create", { providerId: "slow-stop" });
    await c.call("threads.send", { threadId, text: "First" });
    await c.call("threads.send", { threadId, text: "Later", delivery: "queue" });
    const archived = await c.call("threads.update", { threadId, archived: true, title: "Paused" });
    expect(archived).toMatchObject({ status: "idle", archivedAt: expect.any(Number), title: "Paused" });
    const messages = await c.call<Message[]>("threads.messages", { threadId });
    expect(messages.at(-1)).toMatchObject({ state: "complete", parts: [{ text: "_Interrupted._" }] });
    expect(await c.call("threads.queue", { threadId })).toMatchObject([{ text: "Later" }]);
    c.ws.close();
  });

  it("keeps the messages that wait when their thread is settled, and gives them back with it", async () => {
    registry.register(slowStop);
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Settling", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "slow-stop" });
    await c.call("threads.send", { threadId: thread.id, text: "First" });
    await c.call("threads.send", { threadId: thread.id, text: "Wait", delivery: "steer", attachments: [{ name: "plan.txt", mime: "text/plain", dataBase64: "UGxhbg==" }] });
    await c.call("threads.send", { threadId: thread.id, text: "Then test", delivery: "queue" });
    const settling = c.call<{ archivedAt: number | null }>("threads.settle", { threadId: thread.id, removeWorktree: false });
    expect((await settling).archivedAt).toBeTruthy();
    const asked = async () =>
      (await c.call<Message[]>("threads.messages", { threadId: thread.id })).flatMap((m) => (m.role === "user" ? m.parts.flatMap((p) => (p.kind === "text" ? p.text : [])) : []));
    const queue = await c.call<QueuedMessage[]>("threads.queue", { threadId: thread.id });
    expect(queue).toMatchObject([{ text: "Wait", attachments: [{ name: "plan.txt" }] }, { text: "Then test" }]);
    expect(await asked()).toEqual(["First"]);
    await expect(c.call("threads.promote", { threadId: thread.id, queueId: queue[1]!.id })).rejects.toThrow(/archived/);
    expect(await c.call("threads.queue", { threadId: thread.id })).toEqual(queue);

    await c.call("threads.update", { threadId: thread.id, archived: false });
    await c.call("threads.promote", { threadId: thread.id, queueId: queue[0]!.id });
    expect(await asked()).toEqual(["First", "Wait"]);
    expect(await c.call("threads.queue", { threadId: thread.id })).toEqual([queue[1]]);
    c.ws.close();
  }, 20_000);

  it("gives a queued message back with its files, once", async () => {
    registry.register(slowStop);
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Second thoughts", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "slow-stop" });
    await c.call("threads.send", { threadId: thread.id, text: "First" });
    const file = { name: "plan.txt", mime: "text/plain", dataBase64: "UGxhbg==" };
    const { queueId } = await c.call<{ queueId: string }>("threads.send", { threadId: thread.id, text: "Follow it", delivery: "queue", attachments: [file] });
    const back = () => c.call("threads.dequeue", { threadId: thread.id, queueId, files: true });
    expect(await back()).toMatchObject({ ok: true, attachments: [file] });
    expect(await back()).toEqual({ ok: false, attachments: [] });
    expect(await c.call("threads.queue", { threadId: thread.id })).toEqual([]);
    c.ws.close();
  });

  it("keeps a queued message that cannot go out, and starts the turn it announced", async () => {
    const c = connect();
    await c.ready;
    const folder = mkdtempSync(join(dir, "gone-"));
    const project = await c.call<{ id: string }>("projects.create", { name: "Gone", path: folder });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock", model: "cloud", mode: "full-access" });
    await c.call("threads.send", { threadId: thread.id, text: "First" });
    const { queueId, turnId } = await c.call<{ queueId: string; turnId: string }>("threads.send", { threadId: thread.id, text: "Second", delivery: "queue" });
    const third = await c.call<{ queueId: string }>("threads.send", { threadId: thread.id, text: "Third", delivery: "queue" });
    await c.call("threads.subscribe", { threadId: thread.id });
    rmSync(folder, { recursive: true });
    await waitFor(() => c.events.some((e) => e.type === "turn.completed"), 10_000);
    await expect(c.call("threads.promote", { threadId: thread.id, queueId: third.queueId })).rejects.toThrow(/Working folder not found/);
    expect((await c.call<{ id: string }[]>("threads.queue", { threadId: thread.id })).map((m) => m.id)).toEqual([queueId, third.queueId]);
    await c.call("threads.dequeue", { threadId: thread.id, queueId: third.queueId });
    mkdirSync(folder);
    await c.call("threads.promote", { threadId: thread.id, queueId });
    expect(await c.call("threads.queue", { threadId: thread.id })).toEqual([]);
    const second = (await c.call<Message[]>("threads.messages", { threadId: thread.id })).findLast((m) => m.role === "user");
    expect(second).toMatchObject({ turnId, parts: [{ kind: "text", text: "Second" }] });
    c.ws.close();
  }, 20_000);
});

describe("runProcess", () => {
  it("reads stdout line by line in pipe mode and pty mode", async () => {
    for (const mode of ["pipe", "pty"] as const) {
      const lines: string[] = [];
      const res = await runProcess(mode, {
        command: process.execPath,
        args: ["-e", "console.log(JSON.stringify({a:1}));console.log('end')"],
        cwd: dir,
        signal: new AbortController().signal,
        onLine: (l) => lines.push(l),
      });
      expect(res.exitCode).toBe(0);
      expect(lines.filter(Boolean)).toEqual(['{"a":1}', "end"]);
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
