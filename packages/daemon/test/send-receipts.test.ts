import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rpcParamSchemas } from "@yume/protocol";
import { ThreadService } from "../src/threads.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

const requestId = "a".repeat(32);
const otherId = "b".repeat(32);
const file = { name: "same.txt", mime: "text/plain", dataBase64: "QQ==" };

describe("a send whose acknowledgement was lost", () => {
  let daemon: TestDaemon;
  let ui: Awaited<ReturnType<TestDaemon["connect"]>>;
  let threadId: string;

  beforeEach(async () => {
    daemon = await startDaemon();
    ui = await daemon.connect();
    threadId = (await ui.call("threads.create", { providerId: "mock", mode: "approval-required" })).id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    daemon.turns.interruptAll();
    await Promise.all(daemon.store.listThreads().map((t) => daemon.turns.waitForIdle(t.id)));
    await daemon.stop();
  });

  it("allows older clients and rejects malformed request ids", () => {
    const schema = rpcParamSchemas["threads.send"];
    expect(schema.safeParse({ threadId, text: "go" }).success).toBe(true);
    for (const id of ["", "a", "Z".repeat(32), "a".repeat(33)]) {
      expect(schema.safeParse({ threadId, text: "go", requestId: id }).success).toBe(false);
      expect(rpcParamSchemas["threads.receipt"].safeParse({ threadId, requestId: id }).success).toBe(false);
    }
  });

  it("does not interrupt its own turn when a second socket retries with steer", async () => {
    const params = { threadId, requestId, text: "continue", attachments: [file] };
    const accepted = await ui.call("threads.send", params);
    ui.ws.terminate();
    const next = await daemon.connect();
    const retried = await next.call("threads.send", { ...params, delivery: "steer" });
    expect(retried).toEqual(accepted);
    expect(await next.call("threads.receipt", { threadId, requestId })).toEqual(accepted);
    expect(daemon.turns.queue(threadId)).toEqual([]);
    expect(daemon.turns.current(threadId)?.turnId).toBe(accepted.turnId);
    expect(daemon.store.listMessages(threadId).filter((m) => m.role === "user")).toHaveLength(1);
    expect(await next.call("threads.receipt", { threadId, requestId: otherId })).toBeNull();
    await expect(next.call("threads.send", { ...params, text: "a different prompt" })).rejects.toThrow(/different message/);
    await expect(next.call("threads.send", { ...params, attachments: [{ ...file, dataBase64: "Qg==" }] })).rejects.toThrow(/different message/);
  });

  it("does not put a queued turn back after it was removed on another device", async () => {
    await ui.call("threads.send", { threadId, text: "Work" });
    const params = { threadId, requestId, text: "More", delivery: "queue" as const };
    const first = await ui.call("threads.send", params);
    if (first.status !== "queued") throw new Error("expected a queued turn");
    expect(await ui.call("threads.send", params)).toEqual(first);
    expect(daemon.turns.queue(threadId)).toHaveLength(1);
    await ui.call("threads.dequeue", { threadId, queueId: first.queueId });
    expect(await ui.call("threads.send", params)).toEqual(first);
    expect(daemon.turns.queue(threadId)).toEqual([]);
    expect(await ui.call("threads.receipt", { threadId, requestId })).toEqual(first);
    expect(await ui.call("threads.send", { ...params, requestId: otherId })).not.toEqual(first);
  });

  it("waits for the initial request when a retry and a receipt read overtake a slow worktree", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const reopen = vi.spyOn(ThreadService.prototype, "bringBack").mockImplementation(() => pending);
    const params = { threadId, requestId, text: "go", delivery: "auto" as const };
    const answer = ui.call("threads.send", params);
    await until("first attempt", () => reopen.mock.calls.length);
    const next = await daemon.connect();
    const read = next.call("threads.receipt", { threadId, requestId });
    const again = next.call("threads.send", params);
    await next.call("threads.queue", { threadId });
    finish();
    const [accepted, receipt, retried] = await Promise.all([answer, read, again]);
    expect(receipt).toEqual(accepted);
    expect(retried).toEqual(accepted);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(daemon.turns.queue(threadId)).toEqual([]);
  });

  it("does not reserve ids for refused requests and scopes each id to its thread", async () => {
    const key = { threadId, requestId };
    await expect(ui.call("threads.send", { ...key, text: "" })).rejects.toThrow(/empty message/i);
    expect(await ui.call("threads.receipt", key)).toBeNull();
    const first = await ui.call("threads.send", { ...key, text: "go" });
    const other = await ui.call("threads.create", { providerId: "mock" });
    expect(await ui.call("threads.receipt", { ...key, threadId: other.id })).toBeNull();
    expect(await ui.call("threads.send", { ...key, text: "go", threadId: other.id })).not.toEqual(first);
    await ui.call("threads.delete", { threadId: other.id });
    expect(daemon.sqlite.prepare("SELECT count(*) FROM send_receipts").pluck().get()).toBe(1);
  });

  it("rolls back both started and queued messages if their receipt cannot be written", async () => {
    const { store, turns } = daemon;
    const receipt = { requestId, fingerprint: "test" };
    vi.spyOn(store, "saveReceipt").mockImplementation(() => { throw new Error("disk full"); });
    const send = () => turns.submit(threadId, "Never accepted", [], "auto", {}, receipt);
    expect(send).toThrow("disk full");
    expect(store.listMessages(threadId)).toEqual([]);
    expect(store.getThread(threadId)?.status).toBe("idle");
    expect(turns.isBusy(threadId)).toBe(false);
    await ui.call("threads.send", { threadId, text: "First" });
    expect(send).toThrow("disk full");
    expect(store.listQueued()).toEqual([]);
    expect(turns.queue(threadId)).toEqual([]);
    expect(store.receipt(threadId, requestId)).toBeUndefined();
  });
});
