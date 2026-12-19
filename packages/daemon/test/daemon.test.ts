import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { applyMessageEvent, PROTOCOL_VERSION, type DaemonEvent, type Message, type ServerFrame } from "@yume/protocol";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db/index.ts";
import { McpManager } from "../src/mcp/manager.ts";
import { createRegistry } from "../src/providers/registry.ts";
import { runProcess } from "../src/providers/process.ts";
import { startServer } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

let server: Server;
let dir: string;
let url: string;
let mcpUrl: string;
let repo: string;
const TOKEN = "t".repeat(43);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "yume-test-"));
  const config = loadConfig(["--port", "0", "--data-dir", dir], { YUME_TOKEN: TOKEN } as NodeJS.ProcessEnv);
  const { db } = openDb(config.dbPath);
  const store = new Store(db);
  const bus = new EventBus();
  const providers = createRegistry({ processMode: "pipe", enableMock: true });
  const turns = new TurnRunner(store, providers, bus, { dataDir: dir });
  const terminals = new TerminalManager(bus);
  const threads = new ThreadService({ store, providers, turns, terminals, bus, dataDir: dir });
  const mcp = new McpManager(store, bus, "test");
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
  server = await startServer({ config, info, store, providers, turns, threads, terminals, mcp, bus });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  url = `ws://127.0.0.1:${port}/ws`;
  mcpUrl = `http://127.0.0.1:${port}/mcp`;

  // Petit dépôt git pour les worktrees et le panneau Git.
  repo = join(dir, "repo");
  mkdirSync(repo);
  const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "un\ndeux\n");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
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
    for (const id of ["claude-code", "codex", "gemini", "cursor", "antigravity"]) {
      expect(providers.find((p) => p.id === id)?.availability.state).toMatch(/ready|missing/);
    }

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
    const tools = stored[1]!.parts.filter((p) => p.kind === "tool");
    expect(tools.map((t) => t.category)).toEqual(["read", "command", "edit"]);
    expect(tools[2]!.diff).toContain("+bus.publish");
    // Ce que l'UI reconstruit à partir du flux est identique à ce qui est persisté.
    expect(live.map((m) => m.parts)).toEqual(stored.map((m) => m.parts));

    const threads = await c.call<{ title: string; status: string }[]>("threads.list", { projectId: project.id });
    expect(threads[0]).toMatchObject({ title: "Ajoute un mode nuit", status: "idle" });
    c.ws.close();
  });

  it("attend l'accord de l'utilisateur en mode approbation et enregistre les pièces jointes", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Approbation", path: dir });
    const thread = await c.call<{ id: string }>("threads.create", {
      projectId: project.id,
      providerId: "mock",
      model: "nuage",
      mode: "approval-required",
    });
    await c.call("threads.subscribe", { threadId: thread.id });
    const attachment = { name: "note.txt", mime: "text/plain", dataBase64: Buffer.from("bonjour").toString("base64") };
    await c.call("threads.send", { threadId: thread.id, text: "Fais la modif", attachments: [attachment] });

    await waitFor(() => c.events.some((e) => e.type === "message.part" && e.part.kind === "approval" && e.part.status === "pending"), 5000);
    const pending = c.events.find((e) => e.type === "message.part" && e.part.kind === "approval");
    const requestId = pending?.type === "message.part" && pending.part.kind === "approval" ? pending.part.requestId : "";
    expect(await c.call<{ ok: boolean }>("approvals.respond", { threadId: thread.id, requestId, decision: "deny" })).toEqual({ ok: true });
    await waitFor(() => c.events.some((e) => e.type === "turn.completed"), 10_000);

    const stored = await c.call<Message[]>("threads.messages", { threadId: thread.id });
    const att = stored[0]!.parts.find((p) => p.kind === "attachment");
    expect(att).toMatchObject({ name: "note.txt", mime: "text/plain", size: 7 });
    expect(att?.kind === "attachment" && readFileSync(att.path, "utf8")).toBe("bonjour");
    expect(stored[1]!.parts.find((p) => p.kind === "approval")).toMatchObject({ status: "denied" });
    expect(stored[1]!.parts.find((p) => p.kind === "tool" && p.category === "edit")).toMatchObject({ status: "error" });
    c.ws.close();
  });

  it("isole un thread dans un worktree git et expose statut et diff", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Dépôt", path: repo });
    const thread = await c.call<{ id: string; cwd: string; worktree: { branch: string; path: string; baseRef: string } }>("threads.create", {
      projectId: project.id,
      providerId: "mock",
      title: "Mode nuit",
      workspace: "worktree",
    });
    expect(thread.worktree.branch).toMatch(/^yume\/mode-nuit-/);
    expect(thread.worktree.baseRef).toBe("main");
    expect(thread.cwd).toBe(thread.worktree.path);
    expect(existsSync(join(thread.cwd, "a.txt"))).toBe(true);

    writeFileSync(join(thread.cwd, "a.txt"), "un\n2\ntrois\n");
    writeFileSync(join(thread.cwd, "neuf.md"), "# Neuf\n");
    const status = await c.call<{ branch: string; files: { path: string; status: string; additions: number; deletions: number }[] }>("git.status", {
      threadId: thread.id,
    });
    expect(status.branch).toBe(thread.worktree.branch);
    expect(status.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "a.txt", status: "modified", additions: 2, deletions: 1 }),
        expect.objectContaining({ path: "neuf.md", status: "untracked", additions: 1 }),
      ]),
    );
    const diff = await c.call<{ diff: string }>("git.diff", { threadId: thread.id, path: "a.txt" });
    expect(diff.diff).toContain("-deux");
    expect(diff.diff).toContain("+trois");
    const untracked = await c.call<{ diff: string }>("git.diff", { threadId: thread.id, path: "neuf.md" });
    expect(untracked.diff).toContain("+# Neuf");

    // Le dépôt principal n'a pas bougé.
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("un\ndeux\n");

    const settled = await c.call<{ archivedAt: number | null }>("threads.settle", { threadId: thread.id, removeWorktree: true });
    expect(settled.archivedAt).toBeTypeOf("number");
    expect(existsSync(thread.worktree.path)).toBe(false);
    const visible = await c.call<{ id: string }[]>("threads.list", { projectId: project.id });
    expect(visible.find((t) => t.id === thread.id)).toBeUndefined();
    const all = await c.call<{ id: string }[]>("threads.list", { projectId: project.id, includeArchived: true });
    expect(all.find((t) => t.id === thread.id)).toBeDefined();
    c.ws.close();
  });

  it("ouvre un terminal intégré dans le dossier du thread", async () => {
    const c = connect();
    await c.ready;
    const project = await c.call<{ id: string }>("projects.create", { name: "Terminal", path: repo });
    const thread = await c.call<{ id: string }>("threads.create", { projectId: project.id, providerId: "mock" });
    await c.call("threads.subscribe", { threadId: thread.id });
    const term = await c.call<{ terminalId: string; backend: string; cwd: string }>("terminal.open", { threadId: thread.id, cols: 80, rows: 24 });
    expect(term.cwd).toBe(repo);
    await c.call("terminal.input", { terminalId: term.terminalId, data: "echo yume-$((40+2))\r" });
    const output = () =>
      c.events
        .filter((e) => e.type === "terminal.data")
        .map((e) => (e.type === "terminal.data" ? e.data : ""))
        .join("");
    await waitFor(() => output().includes("yume-42"), 8000);
    // Réouverture : même session, historique conservé.
    const again = await c.call<{ terminalId: string; backlog: string }>("terminal.open", { threadId: thread.id, cols: 100, rows: 30 });
    expect(again.terminalId).toBe(term.terminalId);
    expect(again.backlog).toContain("yume-42");
    await c.call("terminal.close", { terminalId: term.terminalId });
    await waitFor(() => c.events.some((e) => e.type === "terminal.exit"), 3000);
    c.ws.close();
  });
});

describe("serveur MCP de Yume", () => {
  it("refuse une requête sans jeton", async () => {
    const res = await fetch(mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
  });

  it("permet à un assistant externe de lancer un thread et de lire la réponse", async () => {
    const client = new Client({ name: "assistant-externe", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_projects", "list_threads", "create_thread", "send_message", "read_thread", "interrupt_thread"]),
    );
    const parse = (r: Awaited<ReturnType<typeof client.callTool>>) => JSON.parse((r.content as { text: string }[])[0]!.text);

    const projects = parse(await client.callTool({ name: "list_projects", arguments: {} })) as { id: string; name: string }[];
    const project = projects.find((p) => p.name === "Yume")!;
    const { thread } = parse(await client.callTool({ name: "create_thread", arguments: { projectId: project.id, providerId: "mock", model: "nuage" } }));
    const sent = parse(await client.callTool({ name: "send_message", arguments: { threadId: thread.id, text: "Résume le projet" } }));
    expect(sent.status).toBe("idle");
    expect(sent.reply).toContain("Résume le projet");
    const read = parse(await client.callTool({ name: "read_thread", arguments: { threadId: thread.id } }));
    expect(read.messages).toHaveLength(2);
    await client.close();
  });

  it("couvre le pilotage à distance : file, redirection, attente, pagination, activité, approbations, clôture", async () => {
    const client = new Client({ name: "assistant-externe", version: "1.0.0" });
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

    const added = await call("add_project", { path: repo, name: "Dépôt" });
    const providers = await call("list_providers", {});
    expect(providers.providers.find((p: { id: string }) => p.id === "mock").capabilities.interactiveApproval).toBe(true);

    // Premier tour lancé à la création, deuxième message mis en file pendant qu'il tourne.
    const created = await call("create_thread", {
      projectId: added.id,
      providerId: "mock",
      message: "Premier",
      attachments: [{ path: join(repo, "a.txt") }],
    });
    expect(created.sent.status).toBe("started");
    const threadId = created.thread.id as string;
    const queued = await call("send_message", { threadId, text: "Deuxième", delivery: "queue", wait: false });
    expect(queued.sent).toMatchObject({ status: "queued", position: 1 });
    expect(queued.queue).toHaveLength(1);
    const done = await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    expect(done).toMatchObject({ status: "idle", stoppedBecause: "idle", queue: [] });
    expect(done.reply).toContain("Deuxième");

    // Pagination des messages : 2 tours = 4 messages.
    const last = await call("read_thread", { threadId, limit: 2 });
    expect(last.total).toBe(4);
    expect(last.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    const first = await call("read_thread", { threadId, limit: 2, before: last.olderCursor, detail: "full" });
    expect(first.messages[0].parts.some((p: { kind: string; name?: string }) => p.kind === "attachment" && p.name === "a.txt")).toBe(true);
    const newer = await call("read_thread", { threadId, after: first.messages[1].id, limit: 10 });
    expect(newer.messages).toHaveLength(2);

    // Activité paginée : lecture, commande, édition à chaque tour.
    const page = await call("get_thread_activity", { threadId, limit: 4 });
    expect(page.total).toBe(6);
    expect(page.items.map((i: { category: string }) => i.category).slice(0, 3)).toEqual(["read", "command", "edit"]);
    const rest = await call("get_thread_activity", { threadId, limit: 4, cursor: page.nextCursor });
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();

    // Redirection : le tour en cours s'arrête et repart avec le nouveau message.
    await call("send_message", { threadId, text: "Tour long", wait: false });
    const steered = await call("send_message", { threadId, text: "Change de cap", delivery: "steer", timeoutSeconds: 30 });
    expect(steered.status).toBe("idle");
    expect(steered.reply).toContain("Change de cap");
    const history = await call("read_thread", { threadId, limit: 4 });
    expect(history.messages[1].text).toContain("Redirigé");

    // « Envoyer maintenant » un message de la file : il passe devant et redirige le tour.
    await call("send_message", { threadId, text: "Tour long bis", wait: false });
    await call("send_message", { threadId, text: "Plus tard", delivery: "queue", wait: false });
    const urgent = await call("send_message", { threadId, text: "Urgent", delivery: "queue", wait: false });
    expect(urgent.queue.map((q: { text: string }) => q.text)).toEqual(["Plus tard", "Urgent"]);
    const promoted = await call("send_queued_now", { threadId, queueId: urgent.sent.queueId });
    expect(promoted.promoted).toBe(true);
    await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    const order = await call("read_thread", { threadId, limit: 6 });
    expect(order.messages.filter((m: { role: string }) => m.role === "user").map((m: { text: string }) => m.text)).toEqual(["Tour long bis", "Urgent", "Plus tard"]);

    // Approbations à distance.
    await call("update_thread", { threadId, mode: "approval-required", title: "Piloté à distance" });
    await call("send_message", { threadId, text: "Modifie a.txt", wait: false });
    const waiting = await call("wait_for_thread", { threadId, timeoutSeconds: 30 });
    expect(waiting.status).toBe("waiting_approval");
    const [approval] = await call("list_approvals", { threadId });
    expect(approval.requestId).toBe(waiting.pendingApprovals[0].requestId);
    await call("respond_approval", { threadId, requestId: approval.requestId, decision: "allow" });
    expect((await call("wait_for_thread", { threadId, timeoutSeconds: 30 })).status).toBe("idle");

    const listed = await call("list_threads", { projectId: added.id, query: "piloté" });
    expect(listed.threads.map((t: { id: string }) => t.id)).toEqual([threadId]);
    const settled = await call("settle_thread", { threadId });
    expect(settled.archived).toBe(true);
    const open = await call("list_threads", { projectId: added.id });
    expect(open.threads.map((t: { id: string }) => t.id)).not.toContain(threadId);
    expect((await call("reopen_thread", { threadId })).archived).toBe(false);
    await client.close();
  }, 60_000);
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
