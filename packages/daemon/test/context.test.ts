import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonEvent, TurnUsage } from "@yume/protocol";
import { openDb } from "../src/db/index.ts";
import { AcpUpdateMapper } from "../src/providers/acp.ts";
import { ClaudeStreamParser } from "../src/providers/claude-code.ts";
import { CodexItemMapper } from "../src/providers/codex-app-server.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { turnShare } from "../src/providers/tokens.ts";
import type { ProviderAdapter, ProviderEvent, TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

/** What Claude Code 2.1.353 answers to `get_context_usage`, shortened. */
const CONTEXT_ANSWER = {
  type: "control_response",
  response: {
    subtype: "success",
    request_id: "context",
    response: {
      categories: [
        { id: "system_prompt", name: "System prompt", tokens: 3784, kind: "used" },
        { id: "system_tools", name: "System tools", tokens: 29248, kind: "used" },
        { id: "system_tools_deferred", name: "System tools (deferred)", tokens: 23272, kind: "deferred" },
        { id: "messages", name: "Messages", tokens: 90_000, kind: "used" },
        { id: "autocompact_buffer", name: "Autocompact buffer", tokens: 633_000, kind: "buffer" },
        { id: "free_space", name: "Free space", tokens: 243_968, kind: "free" },
      ],
      totalTokens: 123_032,
      maxTokens: 1_000_000,
      rawMaxTokens: 1_000_000,
      autoCompactThreshold: 367_000,
      isAutoCompactEnabled: true,
    },
  },
};

describe("context reported by the agents", () => {
  it("Claude Code: categories, then the size of each main request", () => {
    const p = new ClaudeStreamParser();
    const push = (o: unknown) => p.push(JSON.stringify(o));
    expect(push(CONTEXT_ANSWER)).toEqual([
      {
        type: "window",
        usedTokens: 123_032,
        windowTokens: 1_000_000,
        compactAt: 367_000,
        fixed: [
          { id: "system_prompt", tokens: 3784 },
          { id: "system_tools", tokens: 29_248 },
        ],
      },
    ]);
    const delta = { type: "message_delta", usage: { input_tokens: 2, cache_creation_input_tokens: 188, cache_read_input_tokens: 46_178, output_tokens: 6 } };
    expect(push({ type: "stream_event", event: delta, parent_tool_use_id: null })).toEqual([{ type: "window", usedTokens: 46_374 }]);
    expect(push({ type: "stream_event", event: delta, parent_tool_use_id: "toolu_1" })).toEqual([]);
  });

  it("Claude Code: a compaction keeps what is sent with every request", () => {
    const p = new ClaudeStreamParser();
    const push = (o: unknown) => p.push(JSON.stringify(o));
    push(CONTEXT_ANSWER);
    expect(push({ type: "system", subtype: "status", status: "compacting" })).toEqual([{ type: "compaction", status: "running" }]);
    expect(push({ type: "system", subtype: "status", status: null, compact_result: "success" })).toEqual([]);
    expect(push({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 123_032, post_tokens: 9_163 } })).toEqual([
      { type: "compaction", status: "done", beforeTokens: 123_032, afterTokens: 9_163 + 3784 + 29_248 },
    ]);
    expect(push({ type: "system", subtype: "status", status: null, compact_result: "failed" })).toEqual([{ type: "compaction", status: "failed" }]);
  });

  it("an agent that refuses the question changes nothing", () => {
    expect(new ClaudeStreamParser().push(JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: "context", error: "Unknown" } }))).toEqual([]);
  });

  it("Codex: last request and window, and the size after a compaction", () => {
    const events: ProviderEvent[] = [];
    const m = new CodexItemMapper("/", (e) => events.push(e));
    m.setTurn(null);
    const usage = (totalTokens: number) => ({ tokenUsage: { last: { totalTokens, inputTokens: 0, outputTokens: 0 }, modelContextWindow: 258_400 } });
    m.notification("item/started", { item: { type: "contextCompaction", id: "c" } });
    m.notification("thread/tokenUsage/updated", usage(18_138));
    m.notification("item/completed", { item: { type: "contextCompaction", id: "c" } });
    expect(events).toEqual([
      { type: "compaction", status: "running" },
      { type: "window", usedTokens: 18_138, windowTokens: 258_400 },
      { type: "compaction", status: "done", afterTokens: 18_138 },
    ]);
  });

  it("ACP: usage_update", () => {
    const events: ProviderEvent[] = [];
    new AcpUpdateMapper("/", (e) => events.push(e)).apply({ sessionUpdate: "usage_update", used: 53_000, size: 200_000 });
    expect(events).toEqual([{ type: "window", usedTokens: 53_000, windowTokens: 200_000 }]);
  });
});

describe("turnShare", () => {
  const model = (inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, costUsd: number) => ({ model: "claude-haiku-5-5", inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd });
  // Two turns of the same session, as measured.
  const first = { costUsd: 0.0026854, models: [model(2, 5, 34_490, 11_689, 0.0026854)] };
  const second: TurnUsage = { inputTokens: 2, outputTokens: 6, cacheReadTokens: 46_178, cacheWriteTokens: 188, costUsd: 0.00318798, models: [model(4, 11, 80_668, 11_877, 0.00318798)] };

  it("takes the previous turns out of session totals", () => {
    const share = turnShare(second, first);
    expect(share.models).toHaveLength(1);
    expect(share.models![0]).toMatchObject({ inputTokens: 2, outputTokens: 6, cacheReadTokens: 46_178, cacheWriteTokens: 188 });
    expect(share.costUsd).toBeCloseTo(0.00050258, 8);
  });

  it("handles a missing API baseline and a reset counter on resume", () => {
    expect(turnShare({ ...second, apiMs: 3000 }, first).apiMs).toBeUndefined();
    expect(turnShare({ ...second, apiMs: 500 }, { ...first, apiMs: 3000 }).apiMs).toBe(500);
    expect(turnShare({ ...second, apiMs: 4000 }, { ...first, apiMs: 3000 }).apiMs).toBe(1000);
  });

  it("keeps a report that started again from zero", () => {
    const alone: TurnUsage = { inputTokens: 2, outputTokens: 6, cacheReadTokens: 46_178, cacheWriteTokens: 188, costUsd: 0.0005, models: [model(2, 6, 46_178, 188, 0.0005)] };
    expect(turnShare(alone, first)).toEqual(alone);
  });

  it("without earlier totals, keeps the turn's own tokens and lets the price list say the cost", () => {
    expect(turnShare(second, undefined)).toEqual({ inputTokens: 2, outputTokens: 6, cacheReadTokens: 46_178, cacheWriteTokens: 188 });
  });
});

describe("compaction", () => {
  let dir: string;
  let db: ReturnType<typeof openDb>;
  let store: Store;
  let turns: TurnRunner;
  let threadId: string;
  let auto: boolean;
  let runs: string[];
  /** Tokens each turn ends with, and what a compaction does. */
  let used: number;
  let onCompact: (ctx: TurnContext) => Promise<void>;
  let events: DaemonEvent[];

  const compacted = (afterTokens: number) => async (ctx: TurnContext) => {
    ctx.emit({ type: "compaction", status: "running" });
    ctx.emit({ type: "compaction", status: "done", afterTokens });
  };
  /** A compaction that only ends when it is stopped. */
  const endless = (ctx: TurnContext) => new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => resolve(), { once: true }));
  const agent = (compact: boolean): ProviderAdapter => ({
    descriptor: { id: "a", label: "Agent", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false, compact } },
    detect: async () => ({ state: "ready" }),
    async runTurn(ctx) {
      runs.push(ctx.compact ? "compact" : ctx.prompt);
      ctx.emit({ type: "session", sessionId: "s1" });
      if (ctx.compact) return onCompact(ctx);
      ctx.emit({ type: "window", usedTokens: used, windowTokens: 200_000, compactAt: 100_000 });
      ctx.emit({ type: "text", text: "ok" });
    },
  });
  const setup = (compact = true, adapter = agent(compact)) => {
    const registry = new ProviderRegistry();
    registry.register(adapter);
    const bus = new EventBus();
    bus.on("event", (e) => events.push(e));
    turns = new TurnRunner(store, registry, bus, { dataDir: dir, autoCompact: () => auto });
  };
  const thread = () => store.getThread(threadId)!;
  const say = async (text: string) => {
    turns.send(threadId, text);
    await turns.waitForIdle(threadId);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-context-"));
    db = openDb(join(dir, "db.sqlite"));
    store = new Store(db.db);
    const project = store.createProject({ name: "p", path: dir });
    threadId = store.createThread({ projectId: project.id, providerId: "a", model: null, mode: "full-access", effort: null, cwd: dir, worktree: null, parentThreadId: null }).id;
    [auto, runs, used, onCompact, events] = [false, [], 50_000, compacted(12_000), []];
    setup();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("restores the output rate of each reply by turn, without borrowing missing counts", () => {
    for (const [turnId, outputTokens] of [["one", 80], ["two", undefined], ["three", 60]] as const) {
      store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: "complete" });
      store.appendEvent(threadId, turnId, "turn.completed", { usage: { outputTokens, durationMs: 2000 } });
    }
    expect(turns.messages(threadId).map((m) => m.turnStats?.averageTps)).toEqual([40, undefined, 30]);
  });

  it("subtracts cumulative API time on two successive resumes", async () => {
    const totals = [1000, 2500, 3000];
    setup(true, {
      ...agent(true),
      async runTurn(ctx) {
        ctx.emit({ type: "session", sessionId: "s1" });
        ctx.emit({ type: "usage", cumulative: true, usage: { outputTokens: 60, durationMs: 5000, apiMs: totals.shift() } });
      },
    });
    await say("first");
    await say("resume");
    await say("resume again");
    expect(thread().sessions?.a?.totals?.apiMs).toBe(3000);
    const replies = turns.messages(threadId).filter((m) => m.role === "assistant");
    expect(replies.map((m) => m.turnStats?.apiMs)).toEqual([1000, 1500, 500]);
    expect(replies.map((m) => m.turnStats?.averageTps)).toEqual([60, 40, 120]);
  });

  it("restores old replies without wallMs and excludes only actual waits", () => {
    const clock = vi.spyOn(Date, "now");
    const event = (at: number, type: string, payload: object) => {
      clock.mockReturnValue(at);
      store.appendEvent(threadId, "old", type, payload);
    };
    try {
      event(1000, "turn.started", { providerId: "a" });
      event(1100, "tool.start", { toolId: "child", category: "agent" });
      event(2000, "tool.start", { toolId: "cmd", category: "command" });
      event(3000, "approval.requested", { requestId: "r" });
      event(4000, "tool.end", { toolId: "cmd" });
      event(5000, "approval.resolved", { requestId: "r" });
      event(5900, "tool.end", { toolId: "child" });
      store.insertMessage({ threadId, turnId: "old", role: "assistant", parts: [], state: "complete" });
      event(6000, "turn.completed", { usage: { outputTokens: 100, durationMs: 100 } });
      expect(turns.messages(threadId)[0]?.turnStats).toEqual({ durationMs: 5000, waitMs: 3000, averageTps: 50 });
    } finally {
      clock.mockRestore();
    }
  });

  it("hides implausible rates from short historical artifacts", () => {
    store.insertMessage({ threadId, turnId: "old", role: "assistant", parts: [], state: "complete" });
    store.appendEvent(threadId, "old", "turn.completed", { usage: { outputTokens: 2377, durationMs: 1000 } });
    expect(turns.messages(threadId)[0]?.turnStats).toEqual({ durationMs: 1000 });
  });

  it("prefers measured API time and rejects impossible timings", () => {
    for (const apiMs of [500, 0, 4000]) {
      const turnId = String(apiMs);
      store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: "complete" });
      store.appendEvent(threadId, turnId, "turn.completed", { usage: { outputTokens: 60, durationMs: 3000, apiMs } });
    }
    expect(turns.messages(threadId).map((m) => m.turnStats?.averageTps)).toEqual([120, 20, 20]);
  });

  it("keeps the original agent in the stream and history after switching providers", async () => {
    await say("hello");
    store.updateThread(threadId, { providerId: "b" });
    store.appendEvent(threadId, "next", "turn.started", { providerId: "b" });
    store.insertMessage({ threadId, turnId: "next", role: "assistant", parts: [], state: "complete" });
    expect(events).toContainEqual(expect.objectContaining({ type: "message.created", message: expect.objectContaining({ role: "assistant", providerId: "a" }) }));
    expect(turns.messages(threadId).filter((m) => m.role === "assistant").map((m) => m.providerId)).toEqual(["a", "b"]);
  });

  it("keeps interrupted usage and never invents rates for failed or unmeasured turns", () => {
    const add = (turnId: string, type: string, usage: TurnUsage) => {
      store.insertMessage({ threadId, turnId, role: "assistant", parts: [], state: type === "turn.failed" ? "error" : "complete" });
      store.appendEvent(threadId, turnId, type, { usage });
    };
    add("stopped", "turn.interrupted", { outputTokens: 10, durationMs: 500 });
    add("failed", "turn.failed", { outputTokens: 10, durationMs: 500 });
    add("noTime", "turn.completed", { outputTokens: 20 });
    add("zeroTime", "turn.completed", { outputTokens: 20, durationMs: 0 });
    add("noCount", "turn.completed", { durationMs: 2000 });
    add("zeroCount", "turn.completed", { outputTokens: 0, durationMs: 2000 });
    expect(turns.messages(threadId).map((m) => m.turnStats)).toEqual([
      { durationMs: 500, averageTps: 20 }, undefined, undefined, undefined, { durationMs: 2000 }, { durationMs: 2000 },
    ]);
  });

  it("keeps the context with the agent's session, and leaves a mark in the thread", async () => {
    await say("hello");
    expect(thread().sessions?.a?.context).toEqual({ usedTokens: 50_000, windowTokens: 200_000, compactAt: 100_000 });
    expect(await turns.compact(threadId)).toBe("done");
    expect(thread().sessions?.a?.context?.usedTokens).toBe(12_000);
    expect(thread().status).toBe("idle");
    expect(store.listMessages(threadId).at(-1)).toMatchObject({ role: "system", parts: [{ kind: "compaction", status: "done", beforeTokens: 50_000, afterTokens: 12_000 }] });
    expect(turns.threadUsage(threadId).turns).toBe(1);
  });

  it("says when there is nothing to compact, and fails loudly otherwise", async () => {
    expect(await turns.compact(threadId)).toBe("nothing");
    await say("hello");
    onCompact = async () => {};
    expect(await turns.compact(threadId)).toBe("nothing");
    onCompact = async (ctx) => ctx.emit({ type: "compaction", status: "failed" });
    await expect(turns.compact(threadId)).rejects.toThrow("could not compact");
    expect(thread().status).toBe("idle");
    setup(false);
    await expect(turns.compact(threadId)).rejects.toThrow("cannot compact on request");
  });

  it("releases the thread when the compaction setup fails before the agent starts", async () => {
    await say("hello");
    const registry = new ProviderRegistry();
    registry.register(agent(true));
    const failed = new TurnRunner(store, registry, new EventBus(), {
      dataDir: dir,
      yumeMcp: () => { throw new Error("Cannot read settings"); },
    });
    await expect(failed.compact(threadId)).rejects.toThrow("Cannot read settings");
    expect(failed.isRunning(threadId)).toBe(false);
    expect(thread().status).toBe("idle");
    expect(runs).toEqual(["hello"]);
  });

  it.each(["start", "end"])("cleans up the compaction folder when the disk is full at its %s", async (at) => {
    await say("hello");
    for (const name of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(name, dir);
    const full = () => db.sqlite.pragma("query_only = 1");
    if (at === "start") full();
    else onCompact = async () => void full();
    await expect(turns.compact(threadId)).rejects.toThrow("readonly");
    expect(readdirSync(dir).filter((name) => name.startsWith("yume-turn-"))).toEqual([]);
    expect(turns.isRunning(threadId)).toBe(false);
  });

  it("frees the thread when the disk is full at its start or at its end", async () => {
    await say("hello");
    const full = (on: boolean) => db.sqlite.pragma(`query_only = ${on ? 1 : 0}`);
    full(true);
    await expect(turns.compact(threadId)).rejects.toThrow("readonly");
    expect(turns.isRunning(threadId)).toBe(false);
    full(false);
    onCompact = async () => void full(true);
    await expect(turns.compact(threadId)).rejects.toThrow("readonly");
    full(false);
    expect(thread().status).toBe("compacting");
    turns.interrupt(threadId);
    expect(thread().status).toBe("idle");
  });

  it("queues a message sent meanwhile, and sends it right after", async () => {
    await say("hello");
    let release!: () => void;
    onCompact = async (ctx) => {
      await new Promise<void>((r) => (release = r));
      await compacted(12_000)(ctx);
    };
    const done = turns.compact(threadId);
    await vi.waitFor(() => expect(runs).toEqual(["hello", "compact"]));
    expect(thread().status).toBe("compacting");
    expect(turns.isBusy(threadId)).toBe(false);
    expect(turns.submit(threadId, "next")).toMatchObject({ status: "queued" });
    expect(turns.isBusy(threadId)).toBe(true);
    release();
    expect(await done).toBe("done");
    await vi.waitFor(() => expect(runs).toEqual(["hello", "compact", "next"]));
    await turns.waitForIdle(threadId);
  });

  it("Send now stops the compaction, the session stays as it was", async () => {
    await say("hello");
    onCompact = endless;
    const done = turns.compact(threadId);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    turns.submit(threadId, "now", [], "steer");
    expect(await done).toBe("cancelled");
    await vi.waitFor(() => expect(runs).toEqual(["hello", "compact", "now"]));
    await turns.waitForIdle(threadId);
    expect(thread().sessions?.a?.sessionId).toBe("s1");
    expect(store.listMessages(threadId).some((m) => m.role === "system")).toBe(false);
  });

  it("does not start a compaction cancelled while the agent's settings load", async () => {
    await say("hello");
    const done = turns.compact(threadId);
    turns.submit(threadId, "now", [], "steer");
    const outcome = await done;
    await vi.waitFor(() => expect(runs).toContain("now"));
    await turns.waitForIdle(threadId);
    expect(outcome).toBe("cancelled");
    expect(runs).toEqual(["hello", "now"]);
    expect(store.listMessages(threadId).some((m) => m.role === "system")).toBe(false);
  });

  it("does not let a previous reply's background compaction send a stopped turn's queue", async () => {
    auto = true;
    used = 90_000;
    await say("one");
    turns.submit(threadId, "two");
    turns.submit(threadId, "waiting", [], "queue");
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    await new Promise<void>((resolve) => setImmediate(resolve));
    await turns.waitForIdle(threadId);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(runs).toEqual(["one"]);
    expect(turns.queue(threadId)).toMatchObject([{ text: "waiting" }]);
  });

  it("leaves queued work for restart when shutdown cancels compaction", async () => {
    await say("hello");
    onCompact = endless;
    const done = turns.compact(threadId);
    await vi.waitFor(() => expect(runs).toEqual(["hello", "compact"]));
    turns.submit(threadId, "waiting", [], "queue");
    turns.interruptAll();
    expect(await done).toBe("cancelled");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(runs).toEqual(["hello", "compact"]);
    expect(store.listQueued()).toMatchObject([{ text: "waiting" }]);
  });

  it("runs by itself from 80% of the limit, only when the setting is on", async () => {
    used = 80_000;
    await say("one");
    await new Promise((r) => setTimeout(r, 30));
    expect(runs).toEqual(["one"]);
    auto = true;
    used = 79_000;
    await say("two");
    await new Promise((r) => setTimeout(r, 30));
    expect(runs).toEqual(["one", "two"]);
    used = 80_000;
    await say("three");
    await vi.waitFor(() => expect(runs).toEqual(["one", "two", "three", "compact"]));
    await vi.waitFor(() => expect(thread().status).toBe("idle"));
    expect(thread().sessions?.a?.context?.usedTokens).toBe(12_000);
  });

  it("does not insist when a compaction frees nothing", async () => {
    auto = true;
    used = 95_000;
    onCompact = compacted(90_000);
    await say("one");
    await vi.waitFor(() => expect(runs).toEqual(["one", "compact"]));
    await vi.waitFor(() => expect(thread().status).toBe("idle"));
    await say("two");
    await new Promise((r) => setTimeout(r, 30));
    expect(runs).toEqual(["one", "compact", "two"]);
  });

  it("never notifies the end of a compaction as the end of a turn", async () => {
    await say("hello");
    events.length = 0;
    await turns.compact(threadId);
    expect(events.map((e) => (e.type === "thread.updated" ? e.thread.status : e.type)).filter((x, i, a) => x !== a[i - 1])).toEqual(["compacting", "message.created", "idle"]);
  });
});
