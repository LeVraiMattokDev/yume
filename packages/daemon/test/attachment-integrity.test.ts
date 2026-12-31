import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

describe("a missing or incomplete attachment", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let threadId: string;
  const first = { name: "first.txt", mime: "text/plain", dataBase64: "aGVsbG8=" };
  const second = { name: "second.txt", mime: "text/plain", dataBase64: "Ynll" };
  const draft = { text: "Read both", attachments: [first, second] };
  const damage = (path: string, how: string) => how === "missing" ? unlinkSync(path) : writeFileSync(path, "x");
  const afterDrain = () => new Promise<void>((done) => setImmediate(done));

  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const project = await client.call("projects.create", { name: "Drafts", path: daemon.dir });
    threadId = (await client.call("threads.create", { projectId: project.id, providerId: "mock", title: "Test files" })).id;
  });
  afterEach(async () => {
    daemon.turns.interruptAll();
    await daemon.turns.waitForIdle(threadId);
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  });

  function enqueue() {
    const { turns, store } = daemon;
    const running = turns.send(threadId, "First turn");
    turns.submit(threadId, draft.text, draft.attachments, "queue");
    const row = store.listQueued()[0]!;
    const file = row.files[0]!;
    if (!("path" in file)) throw new Error("Missing file path");
    return { running, path: file.path, queueId: row.id };
  }

  it.each(["missing", "truncated"])("does not retry or take back only part of a message when the first file is %s", async (how) => {
    await client.call("threads.send", { threadId, ...draft });
    await daemon.turns.waitForIdle(threadId);
    const before = daemon.store.listMessages(threadId);
    const message = before[0]!;
    damage(message.parts.find((part) => part.kind === "attachment")!.path, how);
    const target = { threadId, messageId: message.id };
    await expect(client.call("threads.send", { threadId, filesOf: message.id, text: draft.text })).rejects.toThrow(/first\.txt/);
    await expect(client.call("threads.draft", { source: "message", ...target })).rejects.toThrow(/first\.txt/);
    await expect(client.call("threads.rewind", { ...target, restoreFiles: false })).rejects.toThrow(/first\.txt/);
    expect(daemon.store.listMessages(threadId)).toEqual(before);
    expect(daemon.providers.get("mock")!.runTurn).toHaveBeenCalledTimes(1);
    await client.call("threads.rewind", { ...target, restoreFiles: false, includeAttachments: false });
    expect(daemon.store.listMessages(threadId)).toEqual([]);
  });

  it.each(["missing", "truncated"])("keeps a queued draft with a %s file until explicitly discarded", async (how) => {
    const { path, queueId } = enqueue();
    daemon.turns.interrupt(threadId);
    await daemon.turns.waitForIdle(threadId);
    const rows = daemon.store.listQueued();
    const queue = daemon.turns.queue(threadId);
    damage(path, how);
    const target = { threadId, queueId };
    await expect(client.call("threads.draft", { source: "queue", ...target })).rejects.toThrow(/first\.txt/);
    await expect(client.call("threads.dequeue", { ...target, files: true })).rejects.toThrow(/first\.txt/);
    await expect(client.call("threads.promote", target)).rejects.toThrow(/first\.txt/);
    expect(daemon.store.listQueued()).toEqual(rows);
    expect(daemon.turns.queue(threadId)).toEqual(queue);
    expect(await client.call("threads.dequeue", target)).toEqual({ ok: true });
    expect(daemon.store.listQueued()).toEqual([]);
    expect(existsSync(path)).toBe(false);
  });

  it.each(["missing", "truncated"])("pauses automatic delivery on a %s file and allows a retry after repair", async (how) => {
    const { path, queueId } = enqueue();
    const { turns, store } = daemon;
    turns.submit(threadId, "Later", [], "queue");
    const rows = store.listQueued();
    damage(path, how);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await turns.waitForIdle(threadId);
    await afterDrain();
    expect(store.listQueued()).toEqual(rows);
    expect(turns.queue(threadId).map((m) => m.text)).toEqual([draft.text, "Later"]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(threadId), expect.objectContaining({ message: expect.stringContaining(first.name) }));
    expect(store.listMessages(threadId)).toHaveLength(2);
    writeFileSync(path, Buffer.from(first.dataBase64, "base64"));
    expect(turns.promote(threadId, queueId)).toBe(true);
    await turns.waitForIdle(threadId);
    await afterDrain();
    await turns.waitForIdle(threadId);
    expect(store.listQueued()).toEqual([]);
    expect(store.listMessages(threadId)).toHaveLength(6);
  });

  it("does not interrupt the active turn to promote a broken message", () => {
    const { running, path, queueId } = enqueue();
    unlinkSync(path);
    expect(() => daemon.turns.promote(threadId, queueId)).toThrow(/first\.txt/);
    expect(daemon.turns.goesOn(threadId, running.turnId)).toBe(true);
    expect(daemon.turns.queue(threadId)).toMatchObject([{ id: queueId }]);
  });
});
