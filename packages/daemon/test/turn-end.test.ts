import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { APPROVAL_MS, type ApprovalDecision, type TurnContext } from "../src/providers/types.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

describe("a turn that ends badly", () => {
  let dir: string;
  let db: ReturnType<typeof openDb>;
  let store: Store;
  let turns: TurnRunner;
  let threadId: string;
  let run: (ctx: TurnContext) => Promise<void>;

  /** Every write fails, as on a full disk. */
  const full = (on: boolean) => db.sqlite.pragma(`query_only = ${on ? 1 : 0}`);
  const reply = () => store.listMessages(threadId).at(-1)!;
  const say = async (text: string) => {
    turns.send(threadId, text);
    await turns.waitForIdle(threadId);
  };
  const afterDrain = () => new Promise<void>((resolve) => setImmediate(resolve));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-turn-end-"));
    db = openDb(join(dir, "db.sqlite"));
    store = new Store(db.db);
    const project = store.createProject({ name: "p", path: dir });
    threadId = store.createThread({ projectId: project.id, providerId: "a", model: null, mode: "full-access", effort: null, cwd: dir, worktree: null, parentThreadId: null }).id;
    const registry = new ProviderRegistry();
    registry.register({
      descriptor: { id: "a", label: "Agent", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: true, images: false } },
      detect: async () => ({ state: "ready" }),
      runTurn: (ctx) => run(ctx),
    });
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("goes on while the disk is full, and saves the whole reply once it has room", async () => {
    run = (ctx) =>
      new Promise((resolve) => {
        // Like an agent, which reports from the handlers of its output.
        setTimeout(() => {
          full(true);
          ctx.emit({ type: "tool.start", toolId: "t1", name: "Bash", title: "Run · ls" });
          full(false);
          ctx.emit({ type: "tool.end", toolId: "t1" });
          resolve();
        });
      });
    await say("go");
    expect(reply()).toMatchObject({ state: "complete", parts: [{ kind: "tool", status: "done" }] });
    expect(store.getThread(threadId)?.status).toBe("idle");
  });

  it("frees the thread when its end cannot be saved, and Stop puts its status right", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "session", sessionId: "s1" });
      ctx.context?.(true);
      full(true);
    };
    await say("go");
    expect(turns.isRunning(threadId)).toBe(false);
    full(false);
    expect(store.getThread(threadId)?.status).toBe("running");
    turns.interrupt(threadId);
    expect(store.getThread(threadId)?.status).toBe("idle");
  });

  it("stays free when a turn could not start", async () => {
    run = async () => {};
    for (const name of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(name, join(dir, "gone"));
    expect(() => turns.send(threadId, "one")).toThrow("ENOENT");
    vi.unstubAllEnvs();
    expect(turns.isRunning(threadId)).toBe(false);
    expect(store.listMessages(threadId)).toEqual([]);
    await say("two");
    expect(reply().state).toBe("complete");
  });

  it("does not take the end of the agent for the user's refusal", async () => {
    run = async (ctx) => {
      void ctx.requestApproval({ toolName: "Bash", title: "Run · ls", input: {} });
      throw new Error("stopped");
    };
    await say("go");
    expect(reply()).toMatchObject({ state: "error", parts: [{ kind: "approval", status: "expired" }] });
  });

  it("refuses at once what the agent asks after Stop", async () => {
    let decision: ApprovalDecision | undefined;
    run = (ctx) =>
      new Promise((resolve) => {
        ctx.signal.addEventListener("abort", async () => {
          decision = await ctx.requestApproval({ toolName: "Bash", title: "Run · ls", input: {} });
          resolve();
        });
        setImmediate(() => turns.interrupt(threadId));
      });
    await say("go");
    expect(decision).toBe("deny");
    expect(reply().parts).toMatchObject([{ kind: "text", text: "_Interrupted._" }]);
  });

  it("refuses for the user after a day, and takes no answer any more", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let decision: ApprovalDecision | undefined;
      run = async (ctx) => {
        decision = await ctx.requestApproval({ toolName: "Bash", title: "Run · ls", input: {}, expiresInMs: APPROVAL_MS });
        await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve));
      };
      turns.send(threadId, "go");
      const [asked] = await vi.waitUntil(() => turns.listApprovals(threadId).length && turns.listApprovals(threadId));
      await vi.advanceTimersByTimeAsync(APPROVAL_MS - 60_000);
      expect(turns.listApprovals(threadId)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(decision).toBe("deny");
      expect(turns.listApprovals(threadId)).toEqual([]);

      expect(turns.respondApproval(threadId, asked!.requestId, "allow", true)).toBe(false);
      expect(turns.allowedTools(threadId)).toEqual([]);
      expect(reply().parts).toMatchObject([{ kind: "approval", status: "expired" }]);
      expect(turns.isRunning(threadId)).toBe(true);
    } finally {
      vi.useRealTimers();
      turns.interrupt(threadId);
      await turns.waitForIdle(threadId);
    }
  });

  it("sends the next message though a program still holds the temporary folder", async () => {
    const prompts: string[] = [];
    let left: ReturnType<typeof spawn> | undefined;
    run = async (ctx) => {
      prompts.push(ctx.prompt);
      left ??= spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: ctx.scratchDir });
    };
    turns.submit(threadId, "one");
    turns.submit(threadId, "two", [], "queue");
    await vi.waitFor(() => expect(prompts).toEqual(["one", "two"]));
    left!.kill();
    await once(left!, "exit");
  });

  it("sends what is said after Stop as soon as the agent has stopped, then what waited", async () => {
    const prompts: string[] = [];
    run = (ctx) => {
      prompts.push(ctx.prompt);
      if (ctx.prompt !== "one") return Promise.resolve();
      return new Promise((resolve) => ctx.signal.addEventListener("abort", () => setTimeout(resolve, 20)));
    };
    turns.submit(threadId, "one");
    turns.submit(threadId, "later", [], "queue");
    await vi.waitFor(() => expect(prompts).toEqual(["one"]));
    turns.interrupt(threadId);
    turns.submit(threadId, "two", [], "auto");
    turns.submit(threadId, "three", [], "auto");
    await vi.waitFor(() => expect(prompts).toEqual(["one", "two", "later", "three"]));
  });

  it.each(["auto", "queue", "steer"] as const)("keeps the normal priority between turns for %s", async (delivery) => {
    const prompts: string[] = [];
    run = async (ctx) => { prompts.push(ctx.prompt); };
    turns.submit(threadId, "first");
    const earlier = turns.submit(threadId, "earlier", [], "queue");
    await turns.waitForIdle(threadId);
    const later = turns.submit(threadId, "later", [], delivery);
    const priority = delivery === "steer";
    const order = priority ? [later, earlier] : [earlier, later];
    const saved = store.listQueued().map((entry) => entry.turnId);
    await vi.waitFor(() => expect(prompts).toHaveLength(3));
    await turns.waitForIdle(threadId);
    expect(prompts).toEqual(priority ? ["first", "later", "earlier"] : ["first", "earlier", "later"]);
    expect(later).toMatchObject({ status: "queued", position: priority ? 1 : 2 });
    expect(saved).toEqual(order.map((entry) => entry.turnId));
    expect(turns.queue(threadId)).toEqual([]);
  });

  it("refuses immediate delivery between turns until the last queued message is removed", async () => {
    run = async () => {};
    turns.submit(threadId, "first");
    turns.submit(threadId, "waiting", [], "queue");
    await turns.waitForIdle(threadId);
    try {
      expect(() => turns.submit(threadId, "late", [], "now")).toThrow("already running");
      turns.dequeue(threadId, turns.queue(threadId)[0]!.id);
      expect(turns.isBusy(threadId)).toBe(false);
      expect(turns.submit(threadId, "fresh", [], "now").status).toBe("started");
    } finally {
      await turns.waitForIdle(threadId);
      await afterDrain();
    }
  });

  it.each(["interrupted", "failed"])("does not drain an earlier reply's queue after a newer turn ends (%s)", async (end) => {
    const prompts: string[] = [];
    run = async (ctx) => {
      prompts.push(ctx.prompt);
      if (ctx.prompt === "newer") throw new Error("failed");
    };
    turns.submit(threadId, "first");
    turns.submit(threadId, "waiting", [], "queue");
    await turns.waitForIdle(threadId);
    // An internal caller starts a turn directly before the first reply's scheduled send runs.
    turns.send(threadId, "newer");
    if (end === "interrupted") turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    await afterDrain();
    expect(prompts).not.toContain("waiting");
    expect(turns.queue(threadId)).toMatchObject([{ text: "waiting" }]);
    expect(turns.isBusy(threadId)).toBe(false);
    await say("resume");
    await afterDrain();
    expect(prompts.slice(-2)).toEqual(["resume", "waiting"]);
    expect(turns.queue(threadId)).toEqual([]);
  });

  it.each(["steer", "queue"] as const)("keeps a pending %s on disk if the daemon stops before the next turn", async (delivery) => {
    run = async () => {};
    turns.submit(threadId, "first");
    turns.submit(threadId, "waiting", [], delivery);
    if (delivery === "queue") await turns.waitForIdle(threadId);
    turns.interruptAll();
    expect(() => turns.submit(threadId, "late", [], "auto")).toThrow("daemon is stopping");
    await turns.waitForIdle(threadId);
    await afterDrain();
    expect(() => turns.promote(threadId, turns.queue(threadId)[0]!.id)).toThrow("daemon is stopping");
    expect(store.listQueued()).toMatchObject([{ text: "waiting" }]);
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(turns.isBusy(threadId)).toBe(false);
  });

  it("can retry a queued turn exactly once after its agent configuration could not be read", async () => {
    const prompts: string[] = [];
    run = async (ctx) => { prompts.push(ctx.prompt); };
    turns.submit(threadId, "first");
    turns.submit(threadId, "waiting", [], "queue");
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    const [queued] = turns.queue(threadId);
    const promote = () => turns.promote(threadId, queued!.id);
    vi.spyOn(store, "listMcpServers").mockImplementationOnce(() => { throw new Error("Read failed"); });
    expect(promote).toThrow("Read failed");
    expect(turns.isRunning(threadId)).toBe(false);
    expect(store.getThread(threadId)?.status).toBe("idle");
    expect(store.listQueued()).toMatchObject([{ turnId: queued!.turnId }]);
    expect(store.listMessages(threadId)).toHaveLength(2);
    expect(promote()).toBe(true);
    expect(promote()).toBe(false);
    await turns.waitForIdle(threadId);
    expect(prompts).toEqual(["waiting"]);
    expect(store.listMessages(threadId).filter((m) => m.turnId === queued!.turnId)).toHaveLength(2);
    expect(store.listQueued()).toEqual([]);
  });

  it("still aborts the agent when the last write at shutdown fails", async () => {
    let active!: TurnContext;
    run = async (ctx) => {
      active = ctx;
      await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve));
    };
    turns.submit(threadId, "first");
    await vi.waitFor(() => expect(active).toBeDefined());
    full(true);
    try {
      expect(() => turns.interruptAll()).not.toThrow();
      expect(active.signal.aborted).toBe(true);
    } finally {
      full(false);
      turns.interrupt(threadId);
      await turns.waitForIdle(threadId);
    }
  });
});
