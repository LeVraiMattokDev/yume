import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { MessagePart } from "@yume/protocol";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { SendReceipts } from "../src/send-receipts.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

const dir = mkdtempSync(join(tmpdir(), "yume-restart-"));
let sqlite: ReturnType<typeof openDb>["sqlite"] | undefined;

afterAll(() => {
  sqlite?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Opens the database like a daemon that starts. */
function start() {
  sqlite?.close();
  const opened = openDb(join(dir, "yume.sqlite"));
  sqlite = opened.sqlite;
  return new Store(opened.db);
}

function newThread(store: Store): string {
  const project = store.createProject({ name: "p", path: dir });
  return store.createThread({
    projectId: project.id,
    providerId: "mock",
    model: null,
    mode: "approval-required",
    effort: null,
    cwd: dir,
    worktree: null,
    parentThreadId: null,
  }).id;
}

describe("a daemon stopped mid turn", () => {
  it("leaves no tool running and no approval waiting, and says the reply was cut", () => {
    let store = start();
    const threadId = newThread(store);
    const tool: MessagePart = { kind: "tool", toolId: "t1", name: "Bash", title: "Run", input: {}, status: "running" };
    const approval: MessagePart = { kind: "approval", requestId: "a1", toolName: "Edit", title: "Edit", input: {}, status: "pending" };
    const write = (parts: MessagePart[], state: "streaming" | "error" | "complete") => store.insertMessage({ threadId, turnId: null, role: "assistant", parts, state });
    write([{ kind: "text", text: "Done" }], "complete");
    write([approval], "error");
    write([{ kind: "text", text: "Let me run it" }, tool, approval, { kind: "compaction", status: "running" }], "streaming");
    store.updateThread(threadId, { status: "running" });

    store = start();
    const [done, older, cut] = store.listMessages(threadId);
    expect(store.getThread(threadId)?.status).toBe("idle");
    expect(done).toMatchObject({ state: "complete", parts: [{ text: "Done" }] });
    expect(older).toMatchObject({ state: "error", parts: [{ kind: "approval", status: "expired" }] });
    expect(cut!.state).toBe("error");
    expect(cut!.parts).toMatchObject([
      { text: "Let me run it" },
      { kind: "tool", status: "error" },
      { kind: "approval", status: "expired" },
      { kind: "compaction", status: "failed" },
      { text: "_Interrupted._" },
    ]);

    // Starting again adds nothing.
    expect(start().listMessages(threadId)).toEqual([done, older, cut]);
  });
});

describe("messages that wait when the daemon stops", () => {
  const file = { name: "plan.txt", mime: "text/plain", dataBase64: Buffer.from("the plan").toString("base64") };
  let asked: TurnContext[] = [];
  /** An agent that works until it is stopped. */
  const runner = (store: Store) => {
    const registry = new ProviderRegistry();
    registry.register({
      descriptor: { id: "mock", label: "Agent", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: true, images: false } },
      detect: async () => ({ state: "ready" }),
      runTurn: (ctx) => {
        asked.push(ctx);
        return new Promise((resolve) => {
          if (ctx.signal.aborted) resolve();
          ctx.signal.addEventListener("abort", () => resolve());
        });
      },
    });
    return new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
  };
  const stop = async (turns: TurnRunner, threadId: string) => {
    turns.interruptAll();
    await turns.waitForIdle(threadId);
  };
  const texts = (turns: TurnRunner, threadId: string) => turns.queue(threadId).map((m) => m.text);

  it("recognizes started and queued requests across a daemon restart", async () => {
    let store = start();
    const threadId = newThread(store);
    const turns = runner(store);
    const first = { threadId, requestId: "a".repeat(32), text: "First" };
    const second = { threadId, requestId: "b".repeat(32), text: "Later", attachments: [file] };
    const receipts = new SendReceipts(store);
    const started = await receipts.send(first, async (id) => turns.submit(threadId, first.text, [], "auto", {}, id));
    const queued = await receipts.send(second, async (id) => turns.submit(threadId, second.text, [file], "queue", {}, id));
    await stop(turns, threadId);

    store = start();
    const again = new SendReceipts(store);
    const unexpected = vi.fn(async () => { throw new Error("Repeated submit"); });
    expect(await again.send(first, unexpected)).toEqual(started);
    expect(await again.send(second, unexpected)).toEqual(queued);
    expect(unexpected).not.toHaveBeenCalled();
    expect(texts(runner(store), threadId)).toEqual(["Later"]);
    const saved = JSON.stringify(store.receipt(threadId, second.requestId));
    for (const content of [file.dataBase64, file.name, second.text]) expect(saved).not.toContain(content);
  });

  it("are still there, in order and with their files, and go out when the user says so", async () => {
    let store = start();
    const threadId = newThread(store);
    let turns = runner(store);
    turns.submit(threadId, "First");
    turns.submit(threadId, "Second", [], "queue");
    turns.submit(threadId, "Third", [file], "queue", { design: "page" });
    const { queueId } = turns.submit(threadId, "Dropped", [], "queue") as { queueId: string };
    turns.dequeue(threadId, queueId);
    const queue = turns.queue(threadId);
    await stop(turns, threadId);

    asked = [];
    store = start();
    turns = runner(store);
    expect(turns.queue(threadId)).toEqual(queue);
    expect(turns.isBusy(threadId)).toBe(false);
    expect(asked).toEqual([]);

    turns.promote(threadId, queue[1]!.id);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toMatchObject({ turnId: queue[1]!.turnId, attachments: [{ name: "plan.txt", size: 8 }] });
    expect(asked[0]!.prompt).toContain("Third");
    await stop(turns, threadId);
    expect(texts(runner(start()), threadId)).toEqual(["Second"]);
  });

  it("keep their files on the disk, also those a Nightly wrote in the database", async () => {
    const saved = (store: Store, threadId: string) => store.listQueued().filter((m) => m.threadId === threadId).flatMap((m) => m.files) as { path: string }[];
    let store = start();
    const threadId = newThread(store);
    store.addQueued({ id: `que_${threadId}`, threadId, turnId: `turn_${threadId}`, position: 1, text: "Hi", files: [file], extras: {}, createdAt: 0 });
    runner(store);
    const [first] = saved(store, threadId);
    expect(readFileSync(first!.path, "utf8")).toBe("the plan");
    expect(JSON.stringify(first)).not.toContain(file.dataBase64);

    store = start();
    const turns = runner(store);
    expect(saved(store, threadId)).toEqual([first]);
    expect(turns.queuedFiles(threadId, `que_${threadId}`)).toEqual([{ ...file, size: 8 }]);
    turns.dequeue(threadId, `que_${threadId}`);
    expect(existsSync(dirname(first!.path))).toBe(false);
  });

  it("keep the place they were moved to", async () => {
    const store = start();
    const threadId = newThread(store);
    const turns = runner(store);
    turns.submit(threadId, "First");
    for (const text of ["a", "b", "c"]) turns.submit(threadId, text, [], "queue");
    // Moved ahead while the agent still stops.
    turns.promote(threadId, turns.queue(threadId)[2]!.id);
    turns.promote(threadId, turns.queue(threadId)[2]!.id);
    expect(texts(turns, threadId)).toEqual(["b", "c", "a"]);
    expect(store.listQueued().filter((m) => m.threadId === threadId).map((m) => m.text)).toEqual(["b", "c", "a"]);
    await vi.waitFor(() => expect(texts(turns, threadId)).toEqual(["c", "a"]));
    await stop(turns, threadId);
    expect(texts(runner(start()), threadId)).toEqual(["c", "a"]);
  });

  const waiting = (store: Store, threadId: string, text: string) => store.addQueued({ id: `que_${threadId}${text}`, threadId, turnId: `turn_${threadId}${text}`, position: 1, text, files: [], extras: {}, createdAt: 0 });

  it("keep their order when a move cannot be saved", async () => {
    const store = start();
    const threadId = newThread(store);
    const turns = runner(store);
    turns.submit(threadId, "First");
    for (const text of ["a", "b"]) turns.submit(threadId, text, [], "queue");
    const before = turns.queue(threadId);
    sqlite!.pragma("query_only = 1");
    expect(() => turns.promote(threadId, before[1]!.id)).toThrow("readonly");
    sqlite!.pragma("query_only = 0");
    expect(turns.queue(threadId)).toEqual(before);
    expect(store.listQueued().filter((m) => m.threadId === threadId).map((m) => m.text)).toEqual(["a", "b"]);
    // The turn it would have replaced goes on, and the next try works.
    expect(turns.goesOn(threadId, turns.current(threadId)?.turnId)).toBe(true);
    expect(turns.promote(threadId, before[1]!.id)).toBe(true);
    await vi.waitFor(() => expect(texts(turns, threadId)).toEqual(["a"]));
    await stop(turns, threadId);
  });

  it.each([
    ["the queue", "DELETE ON main.queued_messages"],
    ["the thread", "UPDATE ON main.threads"],
    ["the reply", "INSERT ON main.messages WHEN new.role = 'assistant'"],
    ["the log", "INSERT ON main.events"],
  ])("are not lost when their turn is cut before it wrote to %s", async (_, write) => {
    let store = start();
    const threadId = newThread(store);
    waiting(store, threadId, "Hi");
    let turns = runner(store);
    sqlite!.exec(`CREATE TEMP TRIGGER cut BEFORE ${write} BEGIN SELECT RAISE(ABORT, 'cut'); END`);
    asked = [];
    expect(() => turns.promote(threadId, turns.queue(threadId)[0]!.id)).toThrow("cut");
    expect(asked).toEqual([]);

    store = start();
    turns = runner(store);
    expect(store.listMessages(threadId)).toEqual([]);
    expect(store.getThread(threadId)).toMatchObject({ status: "idle", title: "New thread" });
    expect(texts(turns, threadId)).toEqual(["Hi"]);
    turns.promote(threadId, turns.queue(threadId)[0]!.id);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await stop(turns, threadId);
  });

  it("do not go out twice: a start that was cut shows in the thread", () => {
    let store = start();
    const threadId = newThread(store);
    waiting(store, threadId, "Hi");
    const turns = runner(store);
    turns.promote(threadId, turns.queue(threadId)[0]!.id);
    // The daemon is killed before the agent did anything.
    store = start();
    expect(store.listQueued().filter((m) => m.threadId === threadId)).toEqual([]);
    expect(store.listMessages(threadId)).toMatchObject([
      { role: "user", parts: [{ text: "Hi" }] },
      { role: "assistant", state: "error", parts: [{ text: "_Interrupted._" }] },
    ]);
  });

  it("do not come back when their turn is in the thread already", () => {
    let store = start();
    const threadId = newThread(store);
    // As a daemon left them that wrote the turn before it took the message out of the queue.
    for (const text of ["sent", "waits"]) waiting(store, threadId, text);
    store.insertMessage({ threadId, turnId: `turn_${threadId}sent`, role: "user", parts: [{ kind: "text", text: "sent" }], state: "complete" });
    store = start();
    expect(texts(runner(store), threadId)).toEqual(["waits"]);
    expect(store.listQueued().filter((m) => m.threadId === threadId).map((m) => m.text)).toEqual(["waits"]);
  });

  it("leave with their thread", () => {
    const store = start();
    const threadId = newThread(store);
    waiting(store, threadId, "Hi");
    store.deleteThread(threadId);
    expect(store.listQueued().filter((m) => m.threadId === threadId)).toEqual([]);
  });
});

describe("a daemon started while another one runs", () => {
  it("gives up before it touches the threads of the other", async () => {
    const store = start();
    const threadId = newThread(store);
    store.updateThread(threadId, { status: "running" });
    const other = createServer().listen(0, "127.0.0.1");
    await once(other, "listening");
    const args = ["--import", "tsx", "src/main.ts", "--port", String((other.address() as AddressInfo).port), "--data-dir", dir];
    const [code] = await once(spawn(process.execPath, args), "exit");
    other.close();
    expect(code).toBe(1);
    expect(store.getThread(threadId)?.status).toBe("running");
  });
});
