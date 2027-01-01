import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { ProviderAdapter, TurnContext } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { cursorRuns } from "../src/shell-runs.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";
import { cursorPlan, UsageService } from "../src/usage.ts";
import { startDaemon, TOKEN, type TestDaemon } from "./fixtures/daemon.ts";

const result = (inputTokens: number, outputTokens: number) =>
  JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done", session_id: "s", usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 } });

const agent = (id: string, runTurn: ProviderAdapter["runTurn"]): ProviderAdapter => ({
  descriptor: { id, label: id, command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: true, interactiveApproval: true, images: false } },
  detect: async () => ({ state: "ready" }),
  runTurn,
});

describe("Cursor runs in a shell command", () => {
  const models = (command: string) => cursorRuns(command).map((r) => r.model);

  it("finds the runs however the command launches them", () => {
    expect(models("cursor-agent -p --model grok-4.7 'fix it'")).toEqual(["grok-4.7"]);
    expect(models("cd /repo && FOO=1 timeout 600 cursor-agent --print --model=grok-4.7 --force \"do; this && that\" 2>&1 | tail -5")).toEqual(["grok-4.7"]);
    expect(models("cursor-agent -p one & agent -p two & wait")).toEqual([null, null]);
    expect(models("OUT=$(cursor-agent -p 'x')")).toEqual([null]);
    expect(models("bash -lc 'cursor-agent -p --model grok-4.7 \"x\"'")).toEqual(["grok-4.7"]);
    expect(models("cursor-agent -p --model grok-4.7 \"$(cat <<'EOF'\nIt's a long prompt\ncursor-agent -p no\nEOF\n)\"")).toEqual(["grok-4.7"]);
  });

  it("finds them on Windows", () => {
    expect(models("& 'C:\\Users\\me\\AppData\\Local\\cursor-agent\\cursor-agent.cmd' -p --model grok-4.7 'x'")).toEqual(["grok-4.7"]);
    expect(models("$out = cursor-agent.ps1 -p 'x'")).toEqual([null]);
    expect(models("powershell.exe -NoProfile -Command \"cursor-agent -p 'x'\"")).toEqual([null]);
    expect(models("cmd /c cursor-agent -p x")).toEqual([null]);
  });

  it("leaves out what is not a run", () => {
    for (const command of [
      "cursor-agent --help",
      "cursor-agent status --format json",
      "cursor-agent -p --list-models",
      "which cursor-agent -p",
      "echo 'cursor-agent -p hi'",
      "git commit -m \"run cursor-agent -p; cursor-agent -p\"",
      "cat > notes.md <<EOF\ncursor-agent -p hi\nEOF",
      "my-agent -p hi",
    ])
      expect(cursorRuns(command), command).toEqual([]);
  });
});

describe("Cursor usage by turn", () => {
  let dir: string;
  let db: ReturnType<typeof openDb>;
  let store: Store;
  let turns: TurnRunner;
  let projectId: string;
  let run: (ctx: TurnContext) => Promise<void>;
  const cursor = () => store.usageSince("cursor", 0);
  const say = async (providerId: string, parentThreadId: string | null = null, mode: "full-access" | "approval-required" = "full-access") => {
    const thread = store.createThread({ projectId, providerId, model: "grok-4.7", mode, effort: null, cwd: dir, worktree: null, parentThreadId });
    turns.send(thread.id, "go");
    await turns.waitForIdle(thread.id);
    return thread.id;
  };
  const shell = (ctx: TurnContext, toolId: string, command: string) => ctx.emit({ type: "tool.start", toolId, name: "shell", title: "Run", category: "command", input: { command } });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-cursor-usage-"));
    db = openDb(join(dir, "db.sqlite"));
    store = new Store(db.db);
    projectId = store.createProject({ name: "p", path: dir }).id;
    const registry = new ProviderRegistry();
    for (const id of ["cursor", "codex"]) registry.register(agent(id, (ctx) => run(ctx)));
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("counts a thread and its sub-thread", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "session", sessionId: ctx.threadId });
      ctx.emit({ type: "usage", usage: { inputTokens: 100, outputTokens: 10 } });
    };
    await say("cursor", await say("cursor"));
    expect(cursor()).toMatchObject({ turns: 2, inputTokens: 200, outputTokens: 20, unmeasured: 0 });
  });

  it("counts a run that failed without a token report, once the agent had started", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "session", sessionId: "s1", model: "grok-4.7" });
      throw new Error("connection lost");
    };
    await say("cursor");
    expect(cursor()).toMatchObject({ turns: 1, inputTokens: 0, unmeasured: 1 });
    // Not signed in, CLI gone: nothing was asked.
    run = async () => Promise.reject(new Error("not signed in"));
    await say("cursor");
    expect(cursor().turns).toBe(1);
  });

  it("gives Cursor the runs another agent starts from its shell, with their tokens when they print them", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "session", sessionId: "s1" });
      // Announced twice, as Codex does.
      for (let i = 0; i < 2; i++) shell(ctx, "t1", "cursor-agent -p --model grok-4.7 --output-format json 'x'");
      ctx.emit({ type: "tool.end", toolId: "t1", output: `${result(5_000, 300)}\n` });
      shell(ctx, "t2", "cursor-agent -p 'y'");
      ctx.emit({ type: "tool.end", toolId: "t2", output: "All done" });
      // One command in the text, three runs in the output.
      shell(ctx, "t3", "for f in a b c; do cursor-agent -p --output-format json $f; done");
      ctx.emit({ type: "tool.end", toolId: "t3", output: [1, 2, 3].map((n) => result(n, 0)).join("\n") });
      // Still running when the turn ends.
      shell(ctx, "t4", "cursor-agent -p 'z'");
      ctx.emit({ type: "usage", usage: { inputTokens: 7, outputTokens: 1 } });
    };
    await say("codex");
    expect(cursor()).toMatchObject({ turns: 6, inputTokens: 5_006, outputTokens: 300, unmeasured: 2 });
    expect(store.usageSince("codex", 0)).toMatchObject({ turns: 1, inputTokens: 7 });
    const report = new UsageService(store, new SettingsService(store), new ProviderRegistry(), {}).report("7d", "UTC");
    expect(report.agents.toSorted((a, b) => a.providerId.localeCompare(b.providerId))).toEqual([{ providerId: "codex", turns: 1 }, { providerId: "cursor", turns: 6 }]);
  });

  it("does not count a command that was refused or a CLI that is not there", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "session", sessionId: "s1" });
      shell(ctx, "t1", "cursor-agent -p 'x'");
      const answer = ctx.requestApproval({ toolName: "shell", toolId: "t1", title: "Run" });
      const [pending] = turns.listApprovals();
      turns.respondApproval(pending!.threadId, pending!.requestId, "deny");
      expect(await answer).toBe("deny");
      ctx.emit({ type: "tool.end", toolId: "t1", output: "Declined", isError: true });
      shell(ctx, "t2", "cursor-agent -p 'x'");
      ctx.emit({ type: "tool.end", toolId: "t2", output: "bash: cursor-agent: command not found", isError: true });
    };
    await say("codex", null, "approval-required");
    expect(cursor().turns).toBe(0);
  });
});

describe("Cursor usage through create_thread", () => {
  let daemon: TestDaemon;
  beforeEach(async () => {
    daemon = await startDaemon();
  });
  afterEach(() => daemon.stop());

  it("counts the threads an agent creates under Cursor", async () => {
    const { store, turns, providers, port } = daemon;
    providers.register(
      agent("cursor", async (ctx) => {
        ctx.emit({ type: "session", sessionId: ctx.threadId });
        ctx.emit({ type: "usage", usage: { inputTokens: 100, outputTokens: 10 } });
      }),
    );
    const project = store.createProject({ name: "p", path: daemon.dir });
    const parent = store.createThread({ projectId: project.id, providerId: "codex", model: null, mode: "full-access", effort: null, cwd: daemon.dir, worktree: null, parentThreadId: null });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}`, [THREAD_HEADER]: parent.id } } }));
    for (const message of ["one", "two"]) {
      const answer = await client.callTool({ name: "create_thread", arguments: { projectId: project.id, providerId: "cursor", message } });
      const { thread } = JSON.parse((answer.content as { text: string }[])[0]!.text);
      expect(thread).toMatchObject({ providerId: "cursor", parentThreadId: parent.id });
      await turns.waitForIdle(thread.id);
    }
    await client.close();
    expect(store.usageSince("cursor", 0)).toMatchObject({ turns: 2, inputTokens: 200 });
  });
});

describe("Cursor plan", () => {
  // What `agent about --format json` of 2026.12.29 prints, signed in or not.
  const about = (subscriptionTier: string | null) => JSON.stringify({ cliVersion: "2026.12.29-c9d2c23", model: "Auto", subscriptionTier, userEmail: null }, null, 2);

  it("reads the plan, and nothing when signed out", () => {
    expect(cursorPlan(about("Pro"))).toBe("Pro");
    expect(cursorPlan(about(null))).toBeNull();
    expect(cursorPlan("error: unknown option '--format'")).toBeUndefined();
  });

  it("shows it without claiming to know the limits, and asks again after an hour", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yume-cursor-plan-"));
    const { db, sqlite } = openDb(join(dir, "db.sqlite"));
    const store = new Store(db);
    let reads = 0;
    let now = Date.now();
    const info = { id: "cursor", label: "Cursor Agent", command: "cursor-agent", availability: { state: "ready" } };
    const reader = async () => (reads++, { groups: [], plan: "Pro", checkedAt: now });
    const usage = new UsageService(store, new SettingsService(store), { list: async () => [info] } as unknown as ProviderRegistry, { cursor: reader });
    const card = async (opts = {}) => (await usage.list(opts, now))[0]!;
    expect(await card()).toMatchObject({ status: "unsupported", refresh: "free", quota: { plan: "Pro", groups: [] } });
    now += 10 * 60_000;
    await card();
    expect(reads).toBe(1);
    await card({ refresh: true });
    now += 61 * 60_000;
    await card();
    expect(reads).toBe(3);
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
