import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AcpUpdateMapper, permissionKey, yumeTool } from "../src/providers/acp.ts";
import { MistralVibeProvider, readVibeQuota } from "../src/providers/mistral-vibe.ts";
import type { ApprovalRequest, ProviderEvent, TurnContext } from "../src/providers/types.ts";
import { vibeQuota } from "../src/providers/vibe-account.ts";
import { startDaemon } from "./fixtures/daemon.ts";

type Json = Record<string, unknown>;

/** Messages as vibe-acp 3.2.9 sends them, shortened. */
describe("Mistral Vibe: its tools in the thread", () => {
  const CWD = process.platform === "win32" ? "C:\\work\\demo" : "/work/demo";
  const inside = (path: string) => join(CWD, path);
  const says = (...texts: string[]) => texts.map((text) => ({ type: "content", content: { type: "text", text } }));

  function mapped(...updates: Json[]) {
    const events: ProviderEvent[] = [];
    const mapper = new AcpUpdateMapper(CWD, (event) => events.push(event));
    for (const update of updates) mapper.apply({ toolCallId: "effect-1", sessionUpdate: "tool_call_update", ...update });
    const last = <T extends ProviderEvent["type"]>(type: T) => events.findLast((event) => event.type === type) as Extract<ProviderEvent, { type: T }> | undefined;
    return { mapper, events, start: last("tool.start"), end: last("tool.end") };
  }

  it("says what each one does", () => {
    const calls: [string, string, Json][] = [
      ["Run · ls -1", "command", { title: "bash: ls -1", kind: "execute", rawInput: { command: "ls -1" }, _meta: { tool_name: "bash", effect_kind: "shell" } }],
      ["Read · src/a.ts", "read", { title: "Reading src/a.ts", kind: "read", locations: [{ path: inside("src/a.ts") }], _meta: { tool_name: "read_file", effect_kind: "file_read" } }],
      ["Edit · ..notes/a.md", "edit", { title: "Editing ..notes/a.md", kind: "edit", locations: [{ path: inside("..notes/a.md") }], _meta: { tool_name: "edit", effect_kind: "file_edit" } }],
      ["Search · TODO", "search", { title: "Searching for 'TODO'", kind: "search", _meta: { tool_name: "grep", effect_kind: "file_search", query: "TODO", search_path: CWD } }],
      ["Web search · vitest", "web", { title: "Searching the web", kind: "search", _meta: { tool_name: "vibe.web_search", effect_kind: "web_search", query: "vitest" } }],
      ["Fetch · https://yume.test/a", "web", { title: "Fetching: yume.test", kind: "fetch", locations: [{ path: "https://yume.test/a" }], _meta: { tool_name: "vibe.web_fetch", effect_kind: "web_fetch" } }],
      ["Skill · release", "other", { title: "Loading skill", kind: "read", _meta: { tool_name: "skill", effect_kind: "skill", skill_name: "release" } }],
      ["Subagent · Read the docs", "agent", { title: "Running explore", kind: "other", _meta: { tool_name: "vibe.task", effect_kind: "subagent", agent: "explore", task: "Read the docs" } }],
      ["MCP · yume · create_thread", "mcp", { title: "mcp_yume.create_thread", kind: "other", rawInput: { title: "T" }, _meta: { tool_name: "mcp_yume.create_thread", effect_kind: "tool" } }],
      ["Searching for relevant tools", "other", { title: "Searching for relevant tools", kind: "other", _meta: { tool_name: "search_tool_functions", effect_kind: "tool" } }],
    ];
    expect(calls.map(([, , call]) => mapped(call).start).map((start) => [start?.title, start?.category])).toEqual(calls.map(([title, category]) => [title, category]));
    expect(mapped({ title: "Writing 2 todos", kind: "other", _meta: { tool_name: "vibe.todo", effect_kind: "todo" } }).events).toEqual([]);
  });

  it("remembers a call: its permission request only gives its id", () => {
    const { mapper } = mapped({ title: "mcp_yume.create_artifact", kind: "other", status: "in_progress", rawInput: { title: "T" }, _meta: { tool_name: "mcp_yume.create_artifact" } });
    const call = mapper.callOf({ toolCallId: "effect-1", kind: null });
    expect(call).toMatchObject({ kind: "other", rawInput: { title: "T" } });
    expect(yumeTool(call)).toBe("create_artifact");
    expect(permissionKey(call, mapper.titleOf("effect-1")!)).toBe("mcp:yume · create_artifact");
  });

  it("shows the edits of a file in one diff, from the thread's folder", () => {
    const edit = (path: string) => ["b", "k"].map((text) => ({ type: "diff", path, oldText: text, newText: text.toUpperCase() }));
    const { start, end } = mapped(
      { title: "Editing f.txt", kind: "edit", status: "in_progress", content: edit("f.txt") },
      { kind: "edit", status: "completed", content: [...edit(inside("f.txt")), ...says("Edited f.txt")] },
    );
    expect(start?.diff).toBe("--- a/f.txt\n+++ b/f.txt\n@@ -1,1 +1,1 @@\n-b\n+B\n@@ -1,1 +1,1 @@\n-k\n+K\n");
    expect(end).toMatchObject({ diff: start?.diff, output: "Edited f.txt", isError: false });
  });

  it("keeps what a tool answered, without the wrapping", () => {
    const shell = (stdout: string, stderr: string, output = "") => mapped({ title: "bash: x", kind: "execute" }, { status: "completed", rawOutput: { stdout, stderr, output, truncated: false } }).end?.output;
    expect(shell("a\n", "", "a\n")).toBe("a\n");
    expect(shell("a", "failed\n")).toBe("a\nfailed\n");
    expect(shell("", "")).toBeUndefined();

    const name = "mcp_yume.list_projects";
    expect(mapped({ title: name, kind: "other", status: "completed", content: says("[]", name), _meta: { tool_name: name } }).end).toMatchObject({ output: "[]", isError: false });
    const error = { code: "invalid_tool_call", message: "unsupported top-level tool" };
    expect(mapped({ title: "x", kind: "other", status: "failed", content: says('{"result":{}}', error.message), rawOutput: { type: "failure", content: [], error } }).end).toMatchObject({ output: error.message, isError: true });
  });

  it("shows one compaction, though /compact announces two", () => {
    const { events } = mapped(
      { title: "Compacting conversation history...", kind: "other", status: "in_progress" },
      { toolCallId: "checkpoint-1", title: "Compacting context", kind: "think", status: "in_progress", _meta: { checkpoint_kind: "compaction" } },
      { title: "Compacted conversation history", status: "completed" },
    );
    expect(events).toEqual([{ type: "compaction", status: "running" }, { type: "compaction", status: "done" }]);
  });
});

describe("Mistral Vibe CLI subscription provider", () => {
  let dir: string;
  let state: string;
  let provider: MistralVibeProvider;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-vibe-"));
    state = join(dir, "auth-state");
    writeFileSync(state, "cli_oidc");
    const shim = join(dir, process.platform === "win32" ? "vibe-acp.cmd" : "vibe-acp");
    const fake = new URL("./fixtures/fake-vibe-acp.mjs", import.meta.url);
    if (process.platform === "win32") {
      copyFileSync(fake, join(dir, "fake-vibe.mjs"));
      writeFileSync(shim, '@"%~dp0\\fake-vibe.mjs" %*\r\n');
    } else {
      copyFileSync(fake, shim);
      chmodSync(shim, 0o755);
    }
    vi.stubEnv("YUME_VIBE_ACP_BIN", shim);
    vi.stubEnv("YUME_NO_ACP", "");
    vi.stubEnv("TEST_VIBE_STATE", state);
    vi.stubEnv("MISTRAL_API_KEY", "inherited-key");
    vi.stubEnv("VIBE_AUTH_MECHANISM", "api_key");
    provider = new MistralVibeProvider();
  });

  afterEach(async () => {
    await provider.release();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function turn(overrides: Partial<TurnContext> = {}) {
    const events: ProviderEvent[] = [];
    const requestApproval = vi.fn(async () => "allow" as const);
    const ctx: TurnContext = {
      threadId: "thread", turnId: "turn", cwd: dir, scratchDir: dir,
      prompt: "Hello", model: "mistral-test", effort: "high", mode: "approval-required", sessionId: null,
      mcpServers: [], attachments: [],
      yumeMcp: { url: "http://127.0.0.1:1/mcp", token: "fake", headers: {}, approvalTool: "fake" },
      emit: (event) => events.push(event), requestApproval, signal: new AbortController().signal,
      ...overrides,
    };
    const reply = () => events.flatMap((event) => (event.type === "text.delta" ? event.text : [])).join("");
    return { events, requestApproval, reply, run: () => provider.runTurn(ctx) };
  }

  /** A turn from start to end, and what the agent answered. */
  async function answer(overrides: Partial<TurnContext> = {}) {
    const played = turn(overrides);
    await played.run();
    return played.reply();
  }

  it("resolves the actual ACP binary and exposes only a subscription as ready", async () => {
    expect(await provider.detect()).toEqual({ state: "ready", version: "3.2.9" });
    for (const auth of ["signed_out", "vibe_home_env_file", "process_env", "os_keyring", "auth_not_required"]) {
      writeFileSync(state, auth);
      expect(await provider.detect()).toEqual({ state: "auth-required", loginCommand: "vibe --setup" });
    }
    writeFileSync(state, "unsupported");
    expect(await provider.detect()).toMatchObject({ state: "unavailable" });
    vi.stubEnv("YUME_NO_ACP", "mistral-vibe");
    expect(await provider.detect()).toMatchObject({ state: "unavailable" });
    await expect(turn().run()).rejects.toThrow("YUME_NO_ACP");
    vi.stubEnv("YUME_NO_ACP", "");
    vi.stubEnv("YUME_VIBE_ACP_BIN", join(dir, "missing"));
    expect(await new MistralVibeProvider().detect()).toMatchObject({ state: "missing", installHint: expect.stringContaining("mistral-vibe") });
  });

  it("streams text and tools, sets the mode and model, and resumes a flushed session", async () => {
    const first = turn();
    await first.run();
    expect(first.requestApproval).toHaveBeenCalledWith(expect.objectContaining({ toolId: "shell", input: { command: "echo hello" } }));
    expect(first.events).toEqual(expect.arrayContaining([
      { type: "session", sessionId: "vibe-session", model: "mistral-test" },
      { type: "reasoning.delta", text: "Thinking" },
      { type: "text.delta", text: "ask mistral-test high resumed=false turn=1 Hello" },
      expect.objectContaining({ type: "tool.end", toolId: "shell", isError: false }),
      { type: "usage", usage: { inputTokens: 7, outputTokens: 34, cacheReadTokens: 5 } },
      { type: "models", models: [
        { id: "devstral-small", label: "Devstral Small", efforts: ["low"] },
        { id: "mistral-test", label: "Mistral Test", efforts: ["low", "high"] },
      ] },
    ]));

    await provider.release();
    const next = turn({ mode: "full-access", sessionId: "vibe-session", model: null, effort: null });
    await next.run();
    expect(next.requestApproval).not.toHaveBeenCalled();
    expect(next.events).toContainEqual({ type: "session", sessionId: "vibe-session", model: "mistral-test", resumed: true });
    expect(next.reply()).toBe("auto-approve mistral-test low resumed=true turn=1 Hello");
  });

  it("stays open for the next turn of its thread, with the mode, model and effort of that turn", async () => {
    expect(await answer({ mode: "full-access" })).toBe("auto-approve mistral-test high resumed=false turn=1 Hello");
    const sessionId = "vibe-session";
    expect(await answer({ sessionId, model: "devstral-small", effort: "low" })).toBe("ask devstral-small low resumed=false turn=2 Hello");

    // Signed out meanwhile: it says so, and is not used again.
    writeFileSync(state, "signed_out");
    await expect(answer({ sessionId })).rejects.toThrow("vibe --setup");
    writeFileSync(state, "cli_oidc");
    expect(await answer({ sessionId })).toContain("resumed=true turn=1");

    // Another folder, or a session dropped by a rewind: not the agent that waits.
    const other = join(dir, "other");
    mkdirSync(other);
    expect(await answer({ sessionId, cwd: other })).toContain("resumed=true turn=1");
    expect(await answer({ cwd: other })).toContain("resumed=false turn=1");
  });

  it("stays open after a stopped turn", async () => {
    const stop = new AbortController();
    const stopped = turn({ signal: stop.signal, requestApproval: () => (stop.abort(), new Promise(() => {})) });
    await stopped.run();
    expect(stopped.reply()).toBe("");
    expect(await answer({ sessionId: "vibe-session" })).toContain("resumed=false turn=1");
  });

  describe("in a folder with instructions", () => {
    const FOLLOWS = "(follows AGENTS.md)";
    let project: string;
    let worktree: string;
    const refuse = (path: string) => writeFileSync(`${state}.trust.toml`, `trusted = []\nuntrusted = [\n    ${JSON.stringify(path)},\n]\n`);

    beforeEach(() => {
      [project, worktree] = ["project", "worktree"].map((name) => join(dir, name)) as [string, string];
      for (const folder of [project, worktree]) {
        mkdirSync(folder);
        writeFileSync(join(folder, "AGENTS.md"), "Be brief.\n");
      }
    });

    it("asks before Vibe reads them, once per session", async () => {
      for (const decision of ["deny", "allow"] as const) {
        const asked = vi.fn(async (_: ApprovalRequest) => decision);
        const first = await answer({ threadId: decision, cwd: project, requestApproval: asked });
        expect(asked.mock.calls.map(([request]) => request.title)).toEqual(["Trust this folder · AGENTS.md", "Run · echo hello"]);
        expect(first.includes(FOLLOWS)).toBe(decision === "allow");
        const next = vi.fn(async (_: ApprovalRequest) => decision);
        await answer({ threadId: decision, cwd: project, sessionId: "vibe-session", requestApproval: next });
        expect(next.mock.calls.map(([request]) => request.title)).toEqual(["Run · echo hello"]);
      }
      // A worktree of this project, now trusted.
      const asked = vi.fn(async (_: ApprovalRequest) => "deny" as const);
      expect(await answer({ cwd: worktree, projectDir: project, requestApproval: asked })).toContain(FOLLOWS);
      expect(asked).toHaveBeenCalledOnce();
    });

    it("has them read with full access, unless the user refused or it is a Baku", async () => {
      expect(await answer({ cwd: project, mode: "full-access", confined: true })).not.toContain(FOLLOWS);
      refuse(dir);
      expect(await answer({ cwd: project, mode: "full-access" })).not.toContain(FOLLOWS);
      refuse(project);
      expect(await answer({ cwd: worktree, projectDir: project, mode: "full-access" })).not.toContain(FOLLOWS);
      refuse(join(dir, "elsewhere"));
      expect(await answer({ cwd: project, mode: "full-access" })).toContain(FOLLOWS);
    });
  });

  it("leaves a Baku without a terminal, next to what the user turned off", async () => {
    vi.stubEnv("VIBE_DISABLED_TOOLS", '["todo"]');
    const baku = turn({ confined: true });
    await baku.run();
    expect(baku.requestApproval).not.toHaveBeenCalled();
    expect(baku.events).toContainEqual(expect.objectContaining({ type: "tool.end", isError: true, output: expect.stringContaining("(todo cron bash git_bash powershell)") }));
  });

  it("reads the limits of the subscription after a turn, and when asked", async () => {
    const quota = {
      groups: [{ name: null, windows: [
        { kind: "week", usedFraction: 0.812, resetsAt: null },
        { kind: "month", usedFraction: 0.375, resetsAt: Date.parse("2027-01-01T00:00:00Z") },
      ] }],
      plan: "Pro",
      checkedAt: expect.any(Number),
    };
    const played = turn();
    await played.run();
    await vi.waitFor(() => expect(played.events).toContainEqual({ type: "quota", quota }));
    expect(await readVibeQuota(provider.descriptor.command)).toEqual(quota);
    writeFileSync(state, "signed_out");
    await expect(readVibeQuota(provider.descriptor.command)).rejects.toThrow("vibe --setup");

    expect(vibeQuota({ status: "ready", plan: { kind: "chat", name: "FREE", title: "Free" }, budget: null })).toMatchObject({ groups: [], plan: "Free" });
    expect(vibeQuota({ status: "unavailable", plan: null, budget: null })).toBeNull();
  });

  it("tells its models before the first message", async () => {
    const daemon = await startDaemon();
    const client = await daemon.connect();
    try {
      await vi.waitFor(async () => {
        const vibe = (await client.call("providers.list", {})).find((p) => p.id === "mistral-vibe")!;
        expect(vibe.models).toEqual([
          { id: "", label: "Default model", hint: "Devstral Small", resolved: "devstral-small", efforts: ["low"] },
          { id: "devstral-small", label: "Devstral Small", efforts: ["low"] },
          { id: "mistral-test", label: "Mistral Test", efforts: ["low", "high"] },
        ]);
      }, 10_000);
    } finally {
      client.ws.close();
      await daemon.stop();
    }
  });

  it("only keeps the last threads used", async () => {
    for (const threadId of ["a", "b", "c"]) await answer({ threadId });
    expect(await answer({ threadId: "c", sessionId: "vibe-session" })).toContain("resumed=false turn=2");
    expect(await answer({ threadId: "a", sessionId: "vibe-session" })).toContain("resumed=true turn=1");
  });

  it("lets go of a folder that is about to be removed", async () => {
    const daemon = await startDaemon();
    const client = await daemon.connect();
    try {
      const repo = join(daemon.dir, "repo");
      mkdirSync(repo);
      for (const args of [["init", "-q"], ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start"]]) execFileSync("git", args, { cwd: repo });
      const project = await client.call("projects.create", { name: "p", path: repo });
      const { id, worktree } = await client.call("threads.create", { projectId: project.id, providerId: "mistral-vibe", mode: "full-access", workspace: "worktree" });
      await client.call("threads.send", { threadId: id, text: "Hello" });
      await daemon.turns.waitForIdle(id);
      expect(daemon.store.getThread(id)?.status).toBe("idle");
      await client.call("threads.delete", { threadId: id });
      expect(existsSync(worktree!.path)).toBe(false);
    } finally {
      client.ws.close();
      await daemon.stop();
    }
  });

  it("checks credentials again before a turn and refuses to prompt if Ask mode fails", async () => {
    writeFileSync(state, "os_keyring");
    const signedOut = turn();
    await expect(signedOut.run()).rejects.toThrow("vibe --setup");
    expect(signedOut.events).toEqual([]);

    writeFileSync(state, "cli_oidc");
    vi.stubEnv("TEST_VIBE_REJECT_MODE", "1");
    const rejectedMode = turn();
    await expect(rejectedMode.run()).rejects.toThrow("Mode rejected");
    expect(rejectedMode.requestApproval).not.toHaveBeenCalled();
  });
});
