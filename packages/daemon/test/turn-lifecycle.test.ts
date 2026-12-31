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

  async function pauseQueue() {
    const { turns, store } = daemon;
    store.updateThread(threadId, { providerSessionId: "session" });
    turns.send(threadId, "First");
    turns.submit(threadId, "Waiting", [], "queue");
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    return turns.queue(threadId)[0]!.id;
  }

  it.each(["cancelled", "failed", "nothing", "done"])("does not revive a stopped queue when compaction ends with %s", async (end) => {
    const { turns, store } = daemon;
    const queueId = await pauseQueue();
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockImplementation(async (ctx) => {
      if (!ctx.compact) return;
      if (end === "cancelled") turns.interrupt(threadId);
      if (end === "failed") throw new Error("Cannot compact");
      if (end === "done") ctx.emit({ type: "compaction", status: "done", afterTokens: 10 });
    });
    const done = turns.compact(threadId);
    const busy = turns.isBusy(threadId);
    if (end === "failed") await expect(done).rejects.toThrow("Cannot compact");
    else expect(await done).toBe(end);
    await afterDrain();
    expect(store.listQueued()).toMatchObject([{ id: queueId }]);
    expect(turns.queue(threadId)).toMatchObject([{ id: queueId }]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(busy).toBe(false);
  });

  it.each(["before", "after"])("keeps the stopped queue paused when the new message is taken back %s compaction ends", async (when) => {
    const { turns } = daemon;
    const queueId = await pauseQueue();
    vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const done = turns.compact(threadId);
    const sent = turns.submit(threadId, "Changed my mind", [], "auto");
    if (sent.status !== "queued") throw new Error("Expected a queued message");
    expect(turns.isBusy(threadId)).toBe(true);
    if (when === "after") await done;
    expect(turns.dequeue(threadId, sent.queueId)).toBe(true);
    await done;
    await afterDrain();
    expect(turns.queue(threadId)).toMatchObject([{ id: queueId }]);
  });

  it.each(["succeeds", "fails"])("runs a new request before a paused queue and waits to see if it %s", async (end) => {
    const { turns } = daemon;
    const queueId = await pauseQueue();
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockImplementation(async (ctx) => {
      if (!ctx.compact && end === "fails") throw new Error("Turn failed");
    });
    const done = turns.compact(threadId);
    const sent = turns.submit(threadId, "New", [], "auto");
    await done;
    await afterDrain();
    await turns.waitForIdle(threadId);
    await afterDrain();
    await turns.waitForIdle(threadId);
    const prompts = run.mock.calls.map(([ctx]) => ctx.compact ? "Compact" : ctx.prompt);
    expect(prompts).toEqual(end === "fails" ? ["Compact", "New"] : ["Compact", "New", "Waiting"]);
    expect(sent).toMatchObject({ status: "queued", position: 1 });
    expect(turns.queue(threadId)).toMatchObject(end === "fails" ? [{ id: queueId }] : []);
  });

  it("honors Send now on a stopped message during compaction", async () => {
    const { turns } = daemon;
    const queueId = await pauseQueue();
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const done = turns.compact(threadId);
    expect(turns.promote(threadId, queueId)).toBe(true);
    expect(await done).toBe("cancelled");
    await afterDrain();
    await turns.waitForIdle(threadId);
    expect(run.mock.calls.map(([ctx]) => ctx.prompt)).toEqual(["Waiting"]);
    expect(turns.queue(threadId)).toEqual([]);
  });

  it("keeps a promoted message queued if Stop arrives before compaction lets go", async () => {
    const { turns } = daemon;
    const queueId = await pauseQueue();
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const done = turns.compact(threadId);
    expect(turns.promote(threadId, queueId)).toBe(true);
    expect(turns.interrupt(threadId)).toBe(true);
    expect(await done).toBe("cancelled");
    await afterDrain();
    expect(run).not.toHaveBeenCalled();
    expect(turns.queue(threadId)).toMatchObject([{ id: queueId }]);
  });

  it("honors Send now after compaction and before the next turn begins", async () => {
    const { turns } = daemon;
    const queueId = await pauseQueue();
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const done = turns.compact(threadId);
    turns.submit(threadId, "New", [], "auto");
    await done;
    expect(turns.promote(threadId, queueId)).toBe(true);
    await afterDrain();
    await turns.waitForIdle(threadId);
    await afterDrain();
    await turns.waitForIdle(threadId);
    expect(run.mock.calls.map(([ctx]) => ctx.compact ? "Compact" : ctx.prompt)).toEqual(["Compact", "Waiting", "New"]);
    expect(turns.queue(threadId)).toEqual([]);
  });

  it("resumes a scheduled delivery if compaction starts between two turns", async () => {
    const { turns, store } = daemon;
    store.updateThread(threadId, { providerSessionId: "session" });
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    turns.send(threadId, "First");
    turns.submit(threadId, "Next", [], "queue");
    await turns.waitForIdle(threadId);
    expect(await turns.compact(threadId)).toBe("nothing");
    await afterDrain();
    await turns.waitForIdle(threadId);
    expect(run.mock.calls.map(([ctx]) => ctx.compact ? "Compact" : ctx.prompt)).toEqual(["First", "Compact", "Next"]);
  });
});
