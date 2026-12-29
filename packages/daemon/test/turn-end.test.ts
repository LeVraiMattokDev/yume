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
});
