import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { APPROVAL_TOOL, THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { AntigravityProvider } from "../src/providers/antigravity.ts";
import { AcpUpdateMapper, runAcpTurn } from "../src/providers/acp.ts";
import { ClaudeStreamParser } from "../src/providers/claude-code.ts";
import { CodexItemMapper, runCodexAppServerTurn } from "../src/providers/codex-app-server.ts";
import { CursorProvider, CursorStreamParser } from "../src/providers/cursor.ts";
import { GeminiProvider, GeminiStreamParser } from "../src/providers/gemini.ts";
import * as processTools from "../src/providers/process.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { ProviderAdapter, TurnContext } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { ShellRuns, type ShellRun } from "../src/shell-runs.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";
import { cursorPlan, UsageService } from "../src/usage.ts";
import { startDaemon, TOKEN, type TestDaemon } from "./fixtures/daemon.ts";

const cursorRecord = (request_id: string, text = "done") => ({
  type: "result", subtype: "success", is_error: false, duration_ms: 200, result: text, session_id: "s", request_id,
});
const result = (inputTokens: number, outputTokens: number, text = "done", requestId = `r-${inputTokens}-${outputTokens}`) =>
  JSON.stringify({ ...cursorRecord(requestId, text), usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 } });

// stderr from Cursor CLI 2026.12.29, run as `cursor-agent -p hi` with no credentials.
const SIGNED_OUT = "Error: Authentication required. Please run 'agent login' first, or set CURSOR_API_KEY environment variable, or pass --api-key-file, or set CURSOR_API_KEY_FILE.";
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

const agent = (id: string, runTurn: ProviderAdapter["runTurn"]): ProviderAdapter => ({
  descriptor: { id, label: id, command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: true, interactiveApproval: true, images: false } },
  detect: async () => ({ state: "ready" }),
  runTurn,
});

describe("Cursor runs in a shell command", () => {
  const observed = (command: string, output?: string, failed?: boolean) => {
    const runs: ShellRun[] = [];
    const shells = new ShellRuns((r) => runs.push(r));
    shells.start("shell", { command });
    shells.end("shell", output, failed);
    return runs;
  };
  const models = (command: string, output?: string) => observed(command, output).map((r) => r.model);

  it("finds the runs however the command launches them", () => {
    expect(models("cursor-agent -p --model grok-4.7 'fix it'")).toEqual(["grok-4.7"]);
    expect(models("cd /repo && FOO=1 timeout 600 cursor-agent --print --model=grok-4.7 --force --output-format json \"do; this && that\" 2>&1 | tail -5", result(100, 10))).toEqual(["grok-4.7"]);
    expect(models("cursor-agent -p one & cursor-agent -p two & wait")).toEqual([null, null]);
    expect(models("agent -p --output-format stream-json two", result(100, 10))).toEqual([null]);
    expect(models("CURSOR-AGENT.EXE -p hi")).toEqual([null]);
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
      "./agent -p 1234",
      "echo ok # ; cursor-agent -p hi",
      "true || cursor-agent -p hi",
      "echo \\; cursor-agent -p hi",
    ])
      expect(observed(command), command).toEqual([]);
  });

  it.each([
    ['for f in a b c; do echo "$f"; cursor-agent -p --output-format json "$f"; done', 3],
    ['cd /repo && for f in a b c; do cursor-agent -p --output-format json "$f"; done', 3],
    ["cursor-agent -p --output-format json a && cursor-agent -p --output-format json b", 2],
    ["agent -p --output-format json a; agent -p --output-format json b", 2],
    ["cursor-agent -p --output-format json a; echo done; cursor-agent -p --output-format json b", 2],
  ])("keeps all Cursor usage for %s", (command, count) => {
    const expected = Array.from({ length: count }, (_, i) => ({ model: null, usage: { inputTokens: 100 * (i + 1), outputTokens: 10 } }));
    const lines = expected.map(({ usage }) => result(usage.inputTokens, usage.outputTokens));
    if (command.includes('echo "$f"')) {
      for (let i = lines.length - 1; i >= 0; i--) lines.splice(i, 0, ["a", "b", "c"][i]!);
    } else if (command.includes("echo done")) {
      lines.splice(1, 0, "done");
    }
    expect(observed(command, lines.join("\n"))).toEqual(expected);
  });

  it("uses position for ordered results and only a shared model when the launch is ambiguous", () => {
    const first = { inputTokens: 100, outputTokens: 10 };
    const second = { inputTokens: 200, outputTokens: 20 };
    const output = [result(first.inputTokens, first.outputTokens), result(second.inputTokens, second.outputTokens)].join("\n");
    const a = "cursor-agent -p --output-format json --model alpha a";
    const b = "cursor-agent -p --output-format json --model beta b";
    expect(observed(`${a} && ${b}`, output)).toEqual([{ model: "alpha", usage: first }, { model: "beta", usage: second }]);
    expect(observed(`${a} & ${b} & wait`, output)).toEqual([{ model: null, usage: first }, { model: null, usage: second }]);
    expect(observed(`${a} && ${b.replace("beta", "alpha")}`, result(100, 10), true)).toEqual([{ model: "alpha", usage: first }]);
    expect(observed(`${a}; ${b}`, `${result(100, 10)}\n${SIGNED_OUT}`, true)).toEqual([{ model: null, usage: first }]);
  });

  it("counts a replayed Cursor request ID once even when loop helpers repeat output", () => {
    const command = 'for f in a b; do cursor-agent -p --output-format json "$f" | tee out; cat out; done';
    const a = result(100, 10, "done", "a");
    const b = result(100, 10, "done", "b");
    expect(observed(command, [a, a, b, b].join("\n"))).toEqual([
      { model: null, usage: { inputTokens: 100, outputTokens: 10 } },
      { model: null, usage: { inputTokens: 100, outputTokens: 10 } },
    ]);
  });

  it.each([
    ["cd /repo && cursor-agent -p --output-format json 'fix it'", 1],
    ['for f in a b c; do cursor-agent -p --output-format json "$f"; done', 3],
    ["agent -p --output-format json 'fix it'", 1],
  ])("counts unmeasured Cursor results for %s", (command, count) => {
    const lines = Array.from({ length: count }, (_, i) => JSON.stringify(cursorRecord(`unmeasured-${i}`)));
    expect(observed(command, lines.join("\n"))).toEqual(Array.from({ length: count }, () => ({ model: null })));
  });

  it("requires a Cursor request ID and duration for results without token data", () => {
    const command = "agent -p --output-format json 'fix it'";
    const record = cursorRecord("verified");
    expect(observed(command, JSON.stringify({ ...record, request_id: undefined, uuid: "claude" }))).toEqual([]);
    expect(observed(command, JSON.stringify({ ...record, duration_ms: undefined }))).toEqual([]);
    expect(observed(command, JSON.stringify({ ...record, usage: { input_tokens: 100, output_tokens: 10 } }))).toEqual([]);
  });

  it("uses a successful simple && chain as evidence for a plain text run", () => {
    expect(observed("cd /repo && cursor-agent -p 'fix it'", "done")).toEqual([{ model: null }]);
    expect(observed("cd /repo &&\n cursor-agent -p 'fix it';", "done")).toEqual([{ model: null }]);
    expect(observed("bash -lc 'cd /repo && cursor-agent -p hi'", "done")).toEqual([{ model: null }]);
    expect(observed("false && cursor-agent -p hi", "", true)).toEqual([]);
    expect(observed("false && cursor-agent -p hi")).toEqual([]);
    expect(observed("false && (echo ok; cursor-agent -p hi)", "", true)).toEqual([]);
    expect(observed("true || cursor-agent -p hi")).toEqual([]);
    expect(observed("false && cursor-agent -p hi; echo done", "done")).toEqual([]);
    expect(observed("false && cursor-agent -p hi || true")).toEqual([]);
    expect(observed("false && { echo ok; cursor-agent -p hi; }; true")).toEqual([]);
    expect(observed("bash -lc 'false && cursor-agent -p hi'; true")).toEqual([]);
    expect(observed("! bash -lc 'false && cursor-agent -p hi'")).toEqual([]);
  });

  it("ignores uncalled function bodies, including nested groups", () => {
    expect(observed("run_it() { cursor-agent -p hi; }")).toEqual([]);
    expect(observed("run-it () (cursor-agent -p hi)")).toEqual([]);
    expect(observed("function run_it { { echo '}'; cursor-agent -p hi; }; }")).toEqual([]);
    expect(observed("run_it() { echo {; cursor-agent -p no; }; cursor-agent -p yes", "done")).toEqual([{ model: null }]);
  });

  it.each(["bash: cursor-agent: command not found", "zsh:1: command not found: cursor-agent"])("ignores %s", (diagnostic) => {
    expect(observed("cursor-agent -p hi", diagnostic, true)).toEqual([]);
  });

  it("counts no shell request when Cursor fails authentication before a prompt", () => {
    expect(observed("cursor-agent -p hi", SIGNED_OUT, true)).toEqual([]);
    expect(observed("cursor-agent -p hi; true", SIGNED_OUT)).toEqual([]);
    expect(observed("cursor-agent -p --output-format json hi", JSON.stringify({ type: "result", subtype: "error", is_error: true, result: SIGNED_OUT, session_id: "s" }), true)).toEqual([]);
  });

  it("attributes only the Cursor result when another agent also prints JSON", () => {
    const claude = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done", session_id: "claude", usage: { input_tokens: 9000, output_tokens: 500 } });
    const output = [result(100, 10), claude];
    for (const lines of [output, output.toReversed()]) {
      expect(observed("cursor-agent -p --output-format json hi; claude -p b --output-format json", lines.join("\n"))).toEqual([
        { model: null, usage: { inputTokens: 100, outputTokens: 10 } },
      ]);
    }
    expect(observed("false && cursor-agent -p hi; claude -p b --output-format json", claude)).toEqual([]);
    expect(observed("cursor-agent -p hi; claude -p b --output-format json", claude)).toEqual([{ model: null }]);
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
  const say = async (providerId: string, parentThreadId: string | null = null, mode: "full-access" | "approval-required" = "full-access", prompt = "go") => {
    const thread = store.createThread({ projectId, providerId, model: "grok-4.7", mode, effort: null, cwd: dir, worktree: null, parentThreadId });
    turns.send(thread.id, prompt);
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
    for (const id of ["cursor", "codex", "gemini", "antigravity"]) registry.register(agent(id, (ctx) => run(ctx)));
    turns = new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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
      ctx.emit({ type: "submitted" });
      throw new Error("connection lost");
    };
    await say("cursor");
    expect(cursor()).toMatchObject({ turns: 1, inputTokens: 0, unmeasured: 1 });
    // Not signed in, CLI gone: nothing was asked.
    run = async () => Promise.reject(new Error("not signed in"));
    await say("cursor");
    expect(cursor().turns).toBe(1);
  });

  it("does not count an ACP session opened before required mode setup failed", async () => {
    run = (ctx) => runAcpTurn(ctx, {
      launch: { command: process.execPath, args: [fixture("fake-acp-agent.mjs")], env: { FAKE_ACP_REJECT_MODE: "1" } },
      acceptsHttpMcp: true, clientVersion: "test", loginHint: "Log in", requireMode: true,
    });
    const thread = await say("cursor");
    expect(store.getThread(thread)).toMatchObject({ status: "error", providerSessionId: "sess-1" });
    expect(cursor().turns).toBe(0);
  });

  it("does not count an ACP cancellation that produced no model activity", async () => {
    run = (ctx) => runAcpTurn({ ...ctx, model: null }, {
      launch: { command: process.execPath, args: [fixture("fake-acp-agent.mjs")], env: { FAKE_ACP_CANCEL_PROMPT: "1" } },
      acceptsHttpMcp: true, clientVersion: "test", loginHint: "Log in",
    });
    const thread = await say("cursor");
    expect(store.getThread(thread)).toMatchObject({ status: "idle", providerSessionId: "sess-1" });
    expect(cursor().turns).toBe(0);
  });

  it("does not count a Codex thread when turn/start is rejected", async () => {
    run = (ctx) => runCodexAppServerTurn(ctx, {
      launch: { command: process.execPath, args: [fixture("fake-codex-app-server.mjs")], env: { FAKE_CODEX_REJECT_START: "1" } },
      clientVersion: "test",
    });
    const thread = await say("codex");
    expect(store.getThread(thread)).toMatchObject({ status: "error", providerSessionId: "thr-new" });
    expect(store.usageSince("codex", 0).turns).toBe(0);
  });

  it("does not count a Cursor headless result that only reports an authentication error", async () => {
    run = async (ctx) => {
      const parser = new CursorStreamParser();
      for (const obj of [
        { type: "system", subtype: "init", session_id: "cursor-existing" },
        { type: "result", subtype: "error", is_error: true, result: SIGNED_OUT },
      ]) parser.push(JSON.stringify(obj)).forEach(ctx.emit);
      throw new Error(SIGNED_OUT);
    };
    await say("cursor");
    expect(cursor().turns).toBe(0);
  });

  it("does not mistake a headless setup error with empty usage for prompt acceptance", async () => {
    run = async (ctx) => {
      const parser = new GeminiStreamParser();
      for (const obj of [
        { type: "init", session_id: "gemini-existing" },
        { type: "result", status: "error", stats: { input_tokens: 0, output_tokens: 0, duration_ms: 10 }, error: { type: "Auth", message: "not signed in" } },
      ]) parser.push(JSON.stringify(obj)).forEach(ctx.emit);
      throw new Error("not signed in");
    };
    const thread = await say("gemini");
    expect(store.getThread(thread)).toMatchObject({ status: "error", providerSessionId: "gemini-existing" });
    expect(store.usageSince("gemini", 0).turns).toBe(0);
  });

  it.each([
    {
      id: "cursor", Provider: CursorProvider,
      init: { type: "system", subtype: "init", session_id: "s" },
      tool: { type: "tool_call", subtype: "started", call_id: "call", tool_call: { readToolCall: { args: { path: "README.md" } } } },
    },
    {
      id: "gemini", Provider: GeminiProvider,
      init: { type: "init", session_id: "s" },
      tool: { type: "tool_use", tool_name: "read_file", tool_id: "call", parameters: { file_path: "README.md" } },
    },
    {
      id: "antigravity", Provider: AntigravityProvider,
      init: { event: "init", conversation_id: "s" },
      tool: { event: "step_update", step_update: { conversation_id: "s", step_index: 1, step_type: "tool", state: "ACTIVE", tool_info: { name: "read_file", parameters: { file_path: "README.md" } } } },
    },
  ])("counts a headless $id request once its first output is a tool call", async ({ id, Provider, init, tool }) => {
    vi.stubEnv("YUME_NO_ACP", "1");
    const provider = new Provider("pipe");
    let sendTool = false;
    vi.spyOn(processTools, "runProcess").mockImplementation(async (_mode, opts) => {
      opts.onLine(JSON.stringify(init));
      if (sendTool) opts.onLine(JSON.stringify(tool));
      return { exitCode: 1, signal: null, stderrTail: "connection lost", aborted: opts.signal.aborted };
    });

    run = (ctx) => provider.runTurn(ctx);
    const setupFailure = await say(id);
    expect(store.getThread(setupFailure)).toMatchObject({ status: "error", providerSessionId: "s" });
    expect(store.usageSince(id, 0).turns).toBe(0);

    sendTool = true;
    const failure = await say(id);
    expect(store.getThread(failure)?.status).toBe("error");
    expect(store.usageSince(id, 0)).toMatchObject({ turns: 1, unmeasured: 1 });

    run = (ctx) => provider.runTurn({ ...ctx, emit: (e) => {
      ctx.emit(e);
      if (e.type === "tool.start") turns.interrupt(ctx.threadId);
    } });
    const interrupted = await say(id);
    expect(turns.threadUsage(interrupted).turns).toBe(1);
    expect(store.usageSince(id, 0)).toMatchObject({ turns: 2, unmeasured: 2 });
  });

  it("counts an interrupted request only if the provider accepted it", async () => {
    const calls = vi.fn();
    run = async (ctx) => { calls(); ctx.emit({ type: "submitted" }); turns.interrupt(ctx.threadId); };
    const thread = store.createThread({ projectId, providerId: "cursor", model: null, mode: "full-access", effort: null, cwd: dir, worktree: null, parentThreadId: null });
    turns.send(thread.id, "stop before setup");
    expect(turns.interrupt(thread.id)).toBe(true);
    await turns.waitForIdle(thread.id);
    expect(calls).not.toHaveBeenCalled();
    expect(cursor().turns).toBe(0);
    expect(turns.threadUsage(thread.id).turns).toBe(0);

    turns.send(thread.id, "stop after acceptance");
    await turns.waitForIdle(thread.id);
    expect(calls).toHaveBeenCalledOnce();
    expect(cursor()).toMatchObject({ turns: 1, unmeasured: 1 });
    expect(turns.threadUsage(thread.id).turns).toBe(1);
  });

  it("ignores command-shaped non-shell tools and Codex completions marked declined, rejected or skipped", async () => {
    run = async (ctx) => {
      ctx.emit({ type: "tool.start", toolId: "mcp", name: "mcp", title: "MCP", category: "mcp", input: { command: "cursor-agent -p --output-format json hi" } });
      ctx.emit({ type: "tool.end", toolId: "mcp", output: result(100, 10) });
      const mapper = new CodexItemMapper(dir, ctx.emit);
      for (const status of ["declined", "rejected", "skipped"]) {
        const item = { type: "commandExecution", id: status, command: "cursor-agent -p hi" };
        mapper.notification("item/started", { item: { ...item, status: "inProgress" } });
        mapper.notification("item/completed", { item: { ...item, status } });
      }
    };
    await say("codex");
    expect(cursor().turns).toBe(0);
  });

  it("accounts for Codex output past the display limit", async () => {
    const output = result(100, 10, "x".repeat(7_000));
    run = async (ctx) => {
      const mapper = new CodexItemMapper(dir, ctx.emit);
      mapper.notification("item/completed", { item: { type: "commandExecution", id: "long", command: "cursor-agent -p --output-format json hi", status: "completed", aggregatedOutput: output } });
    };
    const thread = await say("codex");
    expect(cursor()).toMatchObject({ turns: 1, inputTokens: 100, outputTokens: 10, unmeasured: 0 });
    const [event] = store.listEventsOfType(thread, "tool.end");
    expect(event?.payload).toMatchObject({ output: `${output.slice(0, 6_000)}\n… (${output.length - 6_000} more characters)` });
  });

  it("accounts for all three Cursor results when Claude's first result exceeds the display limit", async () => {
    run = async (ctx) => {
      const parser = new ClaudeStreamParser();
      const push = (obj: object) => parser.push(JSON.stringify(obj)).forEach(ctx.emit);
      const command = "for f in a b c; do cursor-agent -p --output-format json $f; done";
      push({ type: "assistant", message: { content: [{ type: "tool_use", id: "loop", name: "Bash", input: { command } }] } });
      const content = [result(100, 10, "x".repeat(7_000)), result(200, 20), result(300, 30)].join("\n");
      push({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "loop", content }] } });
    };
    await say("codex");
    expect(cursor()).toMatchObject({ turns: 3, inputTokens: 600, outputTokens: 60, unmeasured: 0 });
  });

  it("finds a Windows Cursor launch supplied in a later ACP rawInput update", async () => {
    run = async (ctx) => {
      const mapper = new AcpUpdateMapper(dir, ctx.emit);
      mapper.apply({ sessionUpdate: "tool_call", toolCallId: "late", kind: "execute", title: "Run command", status: "pending" });
      mapper.apply({ sessionUpdate: "tool_call_update", toolCallId: "late", rawInput: { CommandLine: "CURSOR-AGENT.EXE -p --output-format json hi" } });
      mapper.apply({ sessionUpdate: "tool_call_update", toolCallId: "late", status: "completed", rawOutput: result(100, 10, "x".repeat(7_000)) });
    };
    await say("codex");
    expect(cursor()).toMatchObject({ turns: 1, inputTokens: 100, outputTokens: 10, unmeasured: 0 });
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
      // Only announced when the turn ends.
      shell(ctx, "t4", "cursor-agent -p 'z'");
      ctx.emit({ type: "usage", usage: { inputTokens: 7, outputTokens: 1 } });
    };
    await say("codex");
    expect(cursor()).toMatchObject({ turns: 5, inputTokens: 5_006, outputTokens: 300, unmeasured: 1 });
    expect(store.usageSince("codex", 0)).toMatchObject({ turns: 1, inputTokens: 7 });
    const report = new UsageService(store, new SettingsService(store), new ProviderRegistry(), {}).report("7d", "UTC");
    expect(report.agents.toSorted((a, b) => a.providerId.localeCompare(b.providerId))).toEqual([{ providerId: "codex", turns: 1 }, { providerId: "cursor", turns: 5 }]);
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
  it("drops a Claude Code shell command refused through the MCP permission tool", async () => {
    const { store, turns, providers, port } = daemon;
    const project = store.createProject({ name: "p", path: daemon.dir });
    const thread = store.createThread({ projectId: project.id, providerId: "claude-code", model: null, mode: "approval-required", effort: null, cwd: daemon.dir, worktree: null, parentThreadId: null });
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}`, [THREAD_HEADER]: thread.id } } }));
    const command = "cursor-agent -p hi";
    let called!: (answer: string) => void;
    const result = new Promise<string>((resolve) => (called = resolve));
    providers.register(agent("claude-code", async (ctx) => {
      const answer = await client.callTool({ name: APPROVAL_TOOL, arguments: { tool_name: "Bash", tool_use_id: "refused", input: { command } } });
      called((answer.content as { text: string }[])[0]!.text);
      // Claude can publish the complete input after the permission tool has returned.
      ctx.emit({ type: "tool.start", toolId: "refused", name: "Bash", title: "Run", category: "command", input: { command } });
      ctx.emit({ type: "tool.end", toolId: "refused", isError: true, output: "Tool returned an error." });
    }));
    try {
      turns.send(thread.id, "go");
      const pending = await vi.waitFor(() => {
        const approval = turns.listApprovals(thread.id)[0];
        expect(approval).toBeDefined();
        return approval!;
      });
      expect(turns.respondApproval(thread.id, pending.requestId, "deny")).toBe(true);
      expect(JSON.parse(await result)).toMatchObject({ behavior: "deny" });
      await turns.waitForIdle(thread.id);
      expect(store.usageSince("cursor", 0).turns).toBe(0);
    } finally {
      await client.close();
    }
  });

});

describe("Cursor plan", () => {
  // What `agent about --format json` of 2026.12.29 prints, signed in or not.
  const about = (subscriptionTier: string | null) => JSON.stringify({ cliVersion: "2026.12.29-c9d2c23", model: "Auto", subscriptionTier, userEmail: null }, null, 2);

  it("reads the plan, and nothing when signed out", () => {
    expect(cursorPlan(about("Pro"))).toBe("Pro");
    expect(cursorPlan(about(null))).toBeNull();
    expect(cursorPlan(about("  "))).toBeUndefined();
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
  it("expires the real reader's last successful plan despite failed and malformed retries", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yume-cursor-plan-"));
    const { db, sqlite } = openDb(join(dir, "db.sqlite"));
    const capture = vi.spyOn(processTools, "captureOutput")
      .mockResolvedValueOnce(about("Pro"))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify({ malformed: true }))
      .mockResolvedValueOnce(about(null));
    try {
      const store = new Store(db);
      const settings = new SettingsService(store);
      const info = { id: "cursor", label: "Cursor Agent", command: "cursor-agent", availability: { state: "ready" } };
      const usage = new UsageService(store, settings, { list: async () => [info] } as unknown as ProviderRegistry);
      await usage.list();
      const checkedAt = settings.quota("cursor")!.checkedAt;
      const card = async (opts: Parameters<UsageService["list"]>[0], now: number) => (await usage.list(opts, now))[0]!;
      expect(await card({ refresh: true }, checkedAt + 1_000)).toMatchObject({ quota: { plan: "Pro", checkedAt } });
      const expired = checkedAt + 60 * 60_000;
      expect(await card({}, expired)).toMatchObject({ quota: null });
      expect(settings.quota("cursor")).toMatchObject({ plan: "Pro", checkedAt });
      expect(await card({}, expired + 1_000)).toMatchObject({ quota: null });
      expect(capture).toHaveBeenCalledTimes(3);
      vi.spyOn(Date, "now").mockReturnValue(expired + 60_000);
      expect(await card({}, expired + 60_000)).toMatchObject({ quota: { plan: null, checkedAt: expired + 60_000 } });
      expect(capture).toHaveBeenCalledTimes(4);
    } finally {
      vi.restoreAllMocks();
      sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

});
