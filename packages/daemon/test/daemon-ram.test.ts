import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { messages } from "../src/db/schema.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "yume-daemon-ram-"));
  const db = openDb(join(dir, "db.sqlite"));
  const store = new Store(db.db);
  const project = store.createProject({ name: "p", path: dir });
  const thread = store.createThread({
    projectId: project.id,
    providerId: "a",
    model: null,
    mode: "full-access",
    effort: null,
    cwd: dir,
    worktree: null,
    parentThreadId: null,
  });
  const other = store.createThread({
    projectId: project.id,
    providerId: "a",
    model: null,
    mode: "full-access",
    effort: null,
    cwd: dir,
    worktree: null,
    parentThreadId: null,
  });
  return { dir, db, store, project, thread, other };
}

function listFilesRecursive(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe("Store targeted queries", () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  afterEach(() => {
    ctx.db.sqlite.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  });

  it("getMessage returns only the matching message inside the requested thread", () => {
    const m1 = ctx.store.insertMessage({
      threadId: ctx.thread.id,
      turnId: "t1",
      role: "user",
      parts: [{ kind: "text", text: "hello" }],
      state: "complete",
    });
    const m2 = ctx.store.insertMessage({
      threadId: ctx.other.id,
      turnId: "t2",
      role: "user",
      parts: [{ kind: "text", text: "other" }],
      state: "complete",
    });

    expect(ctx.store.getMessage(ctx.thread.id, m1.id)).toEqual(m1);
    expect(ctx.store.getMessage(ctx.thread.id, m2.id)).toBeUndefined();
    expect(ctx.store.getMessage(ctx.thread.id, "msg_missing")).toBeUndefined();
  });

  it("lastMessage and lastAssistantMessage break same-millisecond ties by rowid DESC", () => {
    const ts = 1_700_000_000_000;
    const insertAt = (id: string, role: "user" | "assistant" | "system", text: string, createdAt: number) => {
      ctx.db.db
        .insert(messages)
        .values({
          id,
          threadId: ctx.thread.id,
          turnId: "t1",
          role,
          parts: [{ kind: "text", text }],
          state: "complete",
          createdAt,
          updatedAt: createdAt,
        })
        .run();
    };

    expect(ctx.store.lastMessage(ctx.thread.id)).toBeUndefined();
    expect(ctx.store.lastAssistantMessage(ctx.thread.id)).toBeUndefined();

    insertAt("msg_z_first", "user", "first", ts);
    insertAt("msg_a_second", "assistant", "assistant one", ts);
    insertAt("msg_m_third", "assistant", "assistant two", ts);
    insertAt("msg_b_fourth", "user", "latest user", ts);
    insertAt("msg_c_older", "assistant", "older timestamp", ts - 10);

    expect(ctx.store.lastMessage(ctx.thread.id)?.id).toBe("msg_b_fourth");
    expect(ctx.store.lastAssistantMessage(ctx.thread.id)?.id).toBe("msg_m_third");
    expect(ctx.store.lastMessage(ctx.other.id)).toBeUndefined();
    expect(ctx.store.lastAssistantMessage(ctx.other.id)).toBeUndefined();
  });

  it("listEventsByTypes filters types, keeps seq order, and handles empty lists", () => {
    ctx.store.appendEvent(ctx.thread.id, "t1", "turn.started", { n: 1 });
    ctx.store.appendEvent(ctx.thread.id, "t1", "tool.start", { big: "payload" });
    ctx.store.appendEvent(ctx.thread.id, "t1", "turn.completed", { n: 2 });
    ctx.store.appendEvent(ctx.thread.id, "t2", "compaction", { n: 3 });
    ctx.store.appendEvent(ctx.other.id, "t3", "turn.completed", { n: 99 });
    ctx.store.appendEvent(ctx.thread.id, "t2", "turn.interrupted", { n: 4 });

    expect(ctx.store.listEventsByTypes(ctx.thread.id, [])).toEqual([]);

    const found = ctx.store.listEventsByTypes(ctx.thread.id, ["turn.completed", "turn.interrupted", "compaction"]);
    expect(found.map((e) => e.type)).toEqual(["turn.completed", "compaction", "turn.interrupted"]);
    expect(found.map((e) => (e.payload as { n: number }).n)).toEqual([2, 3, 4]);
    for (let i = 1; i < found.length; i++) {
      expect(found[i]!.seq).toBeGreaterThan(found[i - 1]!.seq);
    }
  });
});

describe("TurnRunner RAM reductions and leak fixes", () => {
  let ctx: ReturnType<typeof setup>;
  let bus: EventBus;
  let turns: TurnRunner;
  let run: (tctx: TurnContext) => Promise<void>;

  beforeEach(() => {
    ctx = setup();
    bus = new EventBus();
    const registry = new ProviderRegistry();
    registry.register({
      descriptor: {
        id: "a",
        label: "Agent",
        command: null,
        models: [],
        defaultModel: null,
        capabilities: { resume: true, mcp: false, interactiveApproval: true, images: true },
      },
      detect: async () => ({ state: "ready" }),
      runTurn: (tctx) => run(tctx),
    });
    run = async () => {};
    turns = new TurnRunner(ctx.store, registry, bus, { dataDir: ctx.dir });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    ctx.db.sqlite.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  });

  it("threadUsage queries listEventsByTypes instead of listEvents and sums accurately", () => {
    ctx.store.appendEvent(ctx.thread.id, "t1", "tool.start", { output: "huge" });
    ctx.store.appendEvent(ctx.thread.id, "t1", "turn.completed", {
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 2, costUsd: 0.5 },
    });
    ctx.store.appendEvent(ctx.thread.id, "t2", "compaction", {
      usage: { inputTokens: 50, outputTokens: 10, costUsd: 0.25 },
    });
    ctx.store.appendEvent(ctx.thread.id, "t3", "turn.interrupted", {
      usage: { inputTokens: 30, outputTokens: 5, costUsd: 0.1 },
    });

    const byTypesSpy = vi.spyOn(ctx.store, "listEventsByTypes");
    const listAllSpy = vi.spyOn(ctx.store, "listEvents");

    const usage = turns.threadUsage(ctx.thread.id);
    expect(byTypesSpy).toHaveBeenCalledWith(ctx.thread.id, ["turn.completed", "turn.interrupted", "compaction"]);
    expect(listAllSpy).not.toHaveBeenCalled();
    expect(usage.turns).toBe(2);
    expect(usage.inputTokens).toBe(180);
    expect(usage.outputTokens).toBe(35);
    expect(usage.cacheReadTokens).toBe(5);
    expect(usage.cacheWriteTokens).toBe(2);
    expect(usage.costUsd).toBeCloseTo(0.85);
  });

  it("persists queued attachments on disk, reads them on queuedFiles, and cleans up on dequeue", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => (releaseFirst = resolve));
    run = () => firstDone;

    const content = Buffer.from("queued payload bytes");
    const base64 = content.toString("base64");

    turns.submit(ctx.thread.id, "first");
    const queued = turns.submit(
      ctx.thread.id,
      "second",
      [{ name: "note.txt", mime: "text/plain", dataBase64: base64 }],
      "queue",
    );
    expect(queued.status).toBe("queued");
    if (queued.status !== "queued") return;

    const attDir = join(ctx.dir, "attachments", ctx.thread.id);
    const files = listFilesRecursive(attDir);
    expect(files).toHaveLength(1);
    const storedPath = files[0]!;
    expect(readFileSync(storedPath).equals(content)).toBe(true);

    // Raw base64 must not be retained inside the in-memory queue entry.
    const internalEntry = (turns as unknown as { queues: Map<string, unknown[]> }).queues.get(ctx.thread.id)?.[0];
    expect(JSON.stringify(internalEntry)).not.toContain(base64);

    // queuedFiles reads from disk accurately.
    expect(turns.queuedFiles(ctx.thread.id, queued.queueId)).toEqual([
      { name: "note.txt", mime: "text/plain", size: content.length, dataBase64: base64 },
    ]);

    // External dequeue removes the disk file.
    expect(turns.dequeue(ctx.thread.id, queued.queueId)).toBe(true);
    expect(existsSync(storedPath)).toBe(false);

    releaseFirst();
    await turns.waitForIdle(ctx.thread.id);
  });

  it("skips missing queued attachment files safely in queuedFiles", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => (releaseFirst = resolve));
    run = () => firstDone;

    turns.submit(ctx.thread.id, "first");
    const queued = turns.submit(
      ctx.thread.id,
      "second",
      [{ name: "gone.txt", mime: "text/plain", dataBase64: Buffer.from("bye").toString("base64") }],
      "queue",
    );
    if (queued.status !== "queued") throw new Error("expected queued");

    const files = listFilesRecursive(join(ctx.dir, "attachments", ctx.thread.id));
    expect(files).toHaveLength(1);
    unlinkSync(files[0]!);

    expect(turns.queuedFiles(ctx.thread.id, queued.queueId)).toEqual([]);
    expect(turns.dequeue(ctx.thread.id, queued.queueId)).toBe(true);

    releaseFirst();
    await turns.waitForIdle(ctx.thread.id);
  });

  it("drain reuses the queued attachment file on disk without duplicating or deleting it", async () => {
    const receivedPaths: string[] = [];
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => (releaseFirst = resolve));
    let firstTurn = true;
    run = (tctx) => {
      for (const a of tctx.attachments) receivedPaths.push(a.path);
      if (firstTurn) {
        firstTurn = false;
        return firstDone;
      }
      return Promise.resolve();
    };

    const content = Buffer.from("attachment-only");
    turns.submit(ctx.thread.id, "first");
    const queued = turns.submit(
      ctx.thread.id,
      "",
      [{ name: "keep.bin", mime: "application/octet-stream", dataBase64: content.toString("base64") }],
      "queue",
    );
    expect(queued.status).toBe("queued");

    const attDir = join(ctx.dir, "attachments", ctx.thread.id);
    const beforeFiles = listFilesRecursive(attDir);
    expect(beforeFiles).toHaveLength(1);
    const originalPath = beforeFiles[0]!;

    releaseFirst();
    await vi.waitFor(() => expect(receivedPaths).toEqual([originalPath]));
    await turns.waitForIdle(ctx.thread.id);

    const afterFiles = listFilesRecursive(attDir);
    expect(afterFiles).toEqual([originalPath]);
    expect(existsSync(originalPath)).toBe(true);
    expect(readFileSync(originalPath).equals(content)).toBe(true);
  });

  it("thread.deleted clears keepAsIs and queues and removes queued attachment files", async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>((resolve) => (releaseFirst = resolve));
    run = () => firstDone;

    turns.submit(ctx.thread.id, "first");
    const queued = turns.submit(
      ctx.thread.id,
      "later",
      [{ name: "temp.txt", mime: "text/plain", dataBase64: Buffer.from("temp").toString("base64") }],
      "queue",
    );
    expect(queued.status).toBe("queued");

    const attDir = join(ctx.dir, "attachments", ctx.thread.id);
    const files = listFilesRecursive(attDir);
    expect(files).toHaveLength(1);

    const keepAsIs = (turns as unknown as { keepAsIs: Set<string> }).keepAsIs;
    const queues = (turns as unknown as { queues: Map<string, unknown[]> }).queues;
    keepAsIs.add(ctx.thread.id);
    expect(keepAsIs.has(ctx.thread.id)).toBe(true);
    expect(queues.has(ctx.thread.id)).toBe(true);

    bus.publish({ type: "thread.deleted", threadId: ctx.thread.id, projectId: ctx.project.id });

    expect(keepAsIs.has(ctx.thread.id)).toBe(false);
    expect(queues.has(ctx.thread.id)).toBe(false);
    expect(existsSync(files[0]!)).toBe(false);

    releaseFirst();
    await turns.waitForIdle(ctx.thread.id);
  });

  it("lastAssistantMessage returns the live streaming reply without querying listMessages", async () => {
    let emitStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => (emitStarted = resolve));
    const done = new Promise<void>((resolve) => (release = resolve));
    run = (tctx) => {
      tctx.emit({ type: "text.delta", text: "streaming chunk" });
      emitStarted();
      return done;
    };

    const listSpy = vi.spyOn(ctx.store, "listMessages");
    turns.submit(ctx.thread.id, "go");
    await started;

    const live = turns.lastAssistantMessage(ctx.thread.id);
    expect(live?.state).toBe("streaming");
    expect(live?.parts).toEqual([{ kind: "text", text: "streaming chunk" }]);
    expect(listSpy).not.toHaveBeenCalled();

    release();
    await turns.waitForIdle(ctx.thread.id);

    const saved = turns.lastAssistantMessage(ctx.thread.id);
    expect(saved?.state).toBe("complete");
    expect(listSpy).not.toHaveBeenCalled();
  });
});
