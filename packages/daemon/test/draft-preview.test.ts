import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

describe("reading a draft before removing its source", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let projectId: string;
  let threadId: string;
  const file = { name: "été.png", mime: "image/png", dataBase64: "AP+A" };
  const draft = { text: "First line\nSecond line", design: "page" as const, attachments: [file] };
  const expected = { ...draft, attachments: [{ ...file, size: 3 }] };
  const newThread = () => client.call("threads.create", { projectId, providerId: "mock", title: "Test draft" });

  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    projectId = (await client.call("projects.create", { name: "Drafts", path: daemon.dir })).id;
    threadId = (await newThread()).id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  });

  async function sent() {
    await client.call("threads.send", { threadId, ...draft });
    await daemon.turns.waitForIdle(threadId);
    const [user, reply] = await client.call("threads.messages", { threadId });
    const part = user!.parts.find((p) => p.kind === "attachment")!;
    return { request: { source: "message" as const, threadId, messageId: user!.id }, path: part.path, replyId: reply!.id };
  }

  async function queued() {
    daemon.turns.submit(threadId, "First");
    daemon.turns.submit(threadId, draft.text, draft.attachments, "queue", { design: draft.design });
    daemon.turns.interrupt(threadId);
    await daemon.turns.waitForIdle(threadId);
    const [entry] = daemon.store.listQueued();
    const stored = entry!.files[0]!;
    if (!("path" in stored)) throw new Error("Missing queued file");
    return { request: { source: "queue" as const, threadId, queueId: entry!.id }, path: stored.path };
  }

  it("can preview the same queued draft twice, then take it out without returning the files again", async () => {
    const { request, path } = await queued();
    const before = await client.call("threads.queue", { threadId });
    const rows = daemon.store.listQueued();
    client.events.length = 0;
    for (let i = 0; i < 2; i++) expect(await client.call("threads.draft", request)).toEqual(expected);
    expect(await client.call("threads.queue", { threadId })).toEqual(before);
    expect(daemon.store.listQueued()).toEqual(rows);
    expect(readFileSync(path, "base64")).toBe(file.dataBase64);
    expect(client.events).toEqual([]);
    expect(await client.call("threads.dequeue", { threadId, queueId: request.queueId })).toEqual({ ok: true });
    await expect(client.call("threads.draft", request)).rejects.toThrow("Queued message not found");
  });

  it("distinguishes a file-only message from a text-only queue entry", async () => {
    daemon.turns.send(threadId, "", [file]);
    daemon.turns.submit(threadId, "No files", [], "queue");
    daemon.turns.interrupt(threadId);
    await daemon.turns.waitForIdle(threadId);
    const [user] = await client.call("threads.messages", { threadId });
    const [queued] = await client.call("threads.queue", { threadId });
    expect(await client.call("threads.draft", { source: "message", threadId, messageId: user!.id })).toEqual({ text: "", attachments: expected.attachments });
    expect(await client.call("threads.draft", { source: "queue", threadId, queueId: queued!.id })).toEqual({ text: "No files", attachments: [] });
  });

  it("leaves a sent message intact until rewind and skips the second file read when requested", async () => {
    const { request, path } = await sent();
    const before = daemon.store.listMessages(threadId);
    const thread = daemon.store.getThread(threadId);
    client.events.length = 0;
    for (let i = 0; i < 2; i++) expect(await client.call("threads.draft", request)).toEqual(expected);
    expect(daemon.store.listMessages(threadId)).toEqual(before);
    expect(daemon.store.getThread(threadId)).toEqual(thread);
    expect(readFileSync(path, "base64")).toBe(file.dataBase64);
    expect(client.events).toEqual([]);
    // The client has the bytes already. An unreadable path would fail a second read.
    unlinkSync(path);
    mkdirSync(path);
    const params = { threadId, messageId: request.messageId, restoreFiles: false, includeAttachments: false };
    expect(await client.call("threads.rewind", params)).toEqual({ text: draft.text, design: draft.design, restored: false });
    expect(daemon.store.listMessages(threadId)).toEqual([]);
    await expect(client.call("threads.draft", request)).rejects.toThrow("User message not found");
  });

  it.each([undefined, true, false])("returns files on rewind unless opted out with includeAttachments=%s", async (includeAttachments) => {
    const { request } = await sent();
    const params = { threadId, messageId: request.messageId, restoreFiles: false, includeAttachments };
    const fields = includeAttachments === false ? { text: draft.text, design: draft.design } : expected;
    expect(await client.call("threads.rewind", params)).toEqual({ ...fields, restored: false });
  });

  it("refuses a missing thread, another thread's message or queue entry, and an assistant reply", async () => {
    const other = await newThread();
    const { request, replyId } = await sent();
    const { request: waiting } = await queued();
    await expect(client.call("threads.draft", { ...request, threadId: "missing" })).rejects.toThrow("Thread not found");
    await expect(client.call("threads.draft", { ...request, threadId: other.id })).rejects.toThrow("User message not found");
    await expect(client.call("threads.draft", { ...waiting, threadId: other.id })).rejects.toThrow("Queued message not found");
    await expect(client.call("threads.draft", { ...request, messageId: replyId })).rejects.toThrow("User message not found");
    expect(await client.call("threads.draft", request)).toEqual(expected);
    expect(await client.call("threads.draft", waiting)).toEqual(expected);
  });

  it.each(["queue", "message"])("does not return a partial draft if a %s file is missing or unreadable", async (source) => {
    const { request, path } = await (source === "queue" ? queued() : sent());
    const before = daemon.store.listMessages(threadId);
    const queue = daemon.store.listQueued();
    unlinkSync(path);
    await expect(client.call("threads.draft", request)).rejects.toThrow(/attachment/);
    mkdirSync(path);
    await expect(client.call("threads.draft", request)).rejects.toThrow(/attachment/);
    expect(daemon.store.listMessages(threadId)).toEqual(before);
    expect(daemon.store.listQueued()).toEqual(queue);
  });
});
