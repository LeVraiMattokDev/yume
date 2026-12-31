import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

describe("delivery across turns", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let threadId: string;
  const afterDrain = () => new Promise<void>((done) => setImmediate(done));
  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    const project = await client.call("projects.create", { name: "Turns", path: daemon.dir });
    threadId = (await client.call("threads.create", { projectId: project.id, providerId: "mock", title: "Test thread" })).id;
    await client.call("threads.subscribe", { threadId });
  });
  afterEach(async () => {
    daemon.turns.interruptAll();
    await daemon.turns.waitForIdle(threadId);
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  });

  it("still starts and stops an accepted turn when the Baku listener cannot read the thread", async () => {
    const { bus, store, turns } = daemon;
    const read = vi.spyOn(store, "getThread");
    const failure = new Error("Cannot read the thread");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // On turn.started the first thread lookup belongs to the Baku service, before the WebSocket listener.
    bus.prependListener("event", (event) => {
      if (event.type === "turn.started") read.mockImplementationOnce(() => { throw failure; });
    });
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockImplementation((ctx) =>
      new Promise<void>((done) => ctx.signal.addEventListener("abort", () => done(), { once: true })),
    );
    const params = { threadId, requestId: "a".repeat(32), text: "First" };
    const accepted = await client.call("threads.send", params);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(await client.call("threads.send", params)).toEqual(accepted);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("turn.started"), failure);
    expect(client.events).toContainEqual(expect.objectContaining({ type: "turn.started", turnId: accepted.turnId }));
    expect(await client.call("threads.interrupt", { threadId })).toEqual({ ok: true });
    await turns.waitForIdle(threadId);
    expect(turns.isRunning(threadId)).toBe(false);
    expect(store.getThread(threadId)?.status).toBe("idle");
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each(["throws", "rejects"])("delivers the remaining events even if a one-time listener %s", async (failure) => {
    const { bus, store, turns } = daemon;
    const once = vi.fn(() => {
      const error = new Error("Listener failed");
      if (failure === "rejects") return Promise.reject(error);
      throw error;
    });
    bus.prependOnceListener("event", once);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    await client.call("threads.send", { threadId, text: "Start" });
    await turns.waitForIdle(threadId);
    await client.call("threads.messages", { threadId });
    expect(once).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(client.events.filter((e) => e.type === "message.created")).toHaveLength(2);
    expect(client.events).toContainEqual(expect.objectContaining({ type: "turn.completed" }));
    expect(store.getThread(threadId)?.status).toBe("idle");
  });

  it.each(["resolves", "rejects"])("keeps the queue paused when Stop follows Steer and the agent %s later", async (end) => {
    const { turns, store } = daemon;
    let finish!: () => void;
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined).mockImplementationOnce(() =>
      new Promise<void>((resolve, reject) => {
        finish = () => end === "resolves" ? resolve() : reject(new Error("Agent stopped"));
      }),
    );
    await client.call("threads.send", { threadId, text: "First" });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    try {
      await client.call("threads.send", { threadId, text: "Later", delivery: "queue" });
      await client.call("threads.send", { threadId, text: "Next", delivery: "steer" });
      expect(run.mock.calls[0]![0].signal.aborted).toBe(true);
      expect(await client.call("threads.interrupt", { threadId })).toEqual({ ok: true });
    } finally {
      finish();
    }
    await turns.waitForIdle(threadId);
    await afterDrain();
    expect(turns.queue(threadId).map((m) => m.text)).toEqual(["Next", "Later"]);
    expect(store.listQueued().map((m) => m.text)).toEqual(["Next", "Later"]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(turns.isBusy(threadId)).toBe(false);
    expect(store.listMessages(threadId)).toHaveLength(2);
  });
});
