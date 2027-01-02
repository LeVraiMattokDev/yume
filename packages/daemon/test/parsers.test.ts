import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseNumstatZ, parseStatusV2 } from "../src/git.ts";
import { AgyStreamParser, parseAgyModels } from "../src/providers/antigravity.ts";
import { CursorStreamParser, parseCursorModels } from "../src/providers/cursor.ts";
import { GeminiStreamParser } from "../src/providers/gemini.ts";
import { classifyTool } from "../src/providers/tools.ts";
import { ClaudeStreamParser } from "../src/providers/claude-code.ts";
import { CodexJsonParser } from "../src/providers/codex.ts";
import { LineSplitter, stripAnsi } from "../src/providers/process.ts";

const j = (o: unknown) => JSON.stringify(o);

describe("ClaudeStreamParser", () => {
  it("extracts session, deltas, tools and usage without duplicating streamed text", () => {
    const p = new ClaudeStreamParser();
    const lines = [
      j({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5" }),
      j({ type: "stream_event", event: { type: "message_start", message: { id: "m1" } } }),
      j({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } } }),
      j({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "lo" } } }),
      j({
        type: "assistant",
        message: {
          id: "m1",
          content: [
            { type: "text", text: "Hello" },
            { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a/b.ts" } },
          ],
        },
      }),
      j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }),
      j({ type: "result", subtype: "success", total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 } }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events).toEqual([
      { type: "session", sessionId: "s-1", model: "claude-opus-5-5" },
      { type: "submitted" },
      { type: "text.delta", text: "Hel" },
      { type: "text.delta", text: "lo" },
      { type: "tool.start", toolId: "t1", name: "Read", title: "Read · /a/b.ts", category: "read", diff: undefined, input: { file_path: "/a/b.ts" } },
      { type: "tool.end", toolId: "t1", output: "ok", isError: false },
      { type: "usage", cumulative: true, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01, durationMs: undefined } },
    ]);
  });

  it("keeps Claude API time separate from wall time", () => {
    const parser = new ClaudeStreamParser();
    expect(parser.push(j({ type: "result", duration_ms: 8000, duration_api_ms: 1250, usage: { output_tokens: 100 } }))[0])
      .toMatchObject({ type: "usage", usage: { outputTokens: 100, durationMs: 8000, apiMs: 1250 } });
  });

  it("keeps the text of a non-streamed message and reports errors", () => {
    const p = new ClaudeStreamParser();
    expect(p.push(j({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "Hi" }] } }))).toEqual([
      { type: "text", text: "Hi" },
    ]);
    const err = p.push(j({ type: "result", subtype: "error_max_turns", is_error: true, result: "" }));
    expect(err.at(-1)).toEqual({ type: "error", message: "Claude Code: error_max_turns" });
  });
});

describe("CodexJsonParser", () => {
  it("maps thread, commands, message and usage", () => {
    const p = new CodexJsonParser();
    const lines = [
      j({ type: "thread.started", thread_id: "th-9" }),
      j({ type: "turn.started" }),
      j({ type: "item.started", item: { id: "i1", type: "command_execution", command: "ls", status: "in_progress" } }),
      j({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "ls", aggregated_output: "a\nb", exit_code: 0, status: "completed" } }),
      j({ type: "item.completed", item: { id: "i2", type: "agent_message", text: "Done." } }),
      j({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 20 } }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events.map((e) => e.type)).toEqual(["session", "submitted", "tool.start", "tool.end", "text", "usage"]);
    expect(events[3]).toMatchObject({ toolId: "i1", output: "a\nb", isError: false });
    expect(events[4]).toEqual({ type: "text", text: "Done." });
  });

  it("reports turn.failed as an error", () => {
    const p = new CodexJsonParser();
    expect(p.push(j({ type: "turn.failed", error: { message: "quota" } }))).toEqual([{ type: "error", message: "quota" }]);
  });
});

describe("LineSplitter", () => {
  it("joins fragments and strips \\r", () => {
    const out: string[] = [];
    const s = new LineSplitter((l) => out.push(l));
    s.push('{"a":');
    s.push("1}\r\n{\"b\"");
    s.push(":2}\n");
    s.push("end");
    s.flush();
    expect(out).toEqual(['{"a":1}', '{"b":2}', "end"]);
  });

  it("strips ANSI sequences", () => {
    expect(stripAnsi("\u001b[32m{\"ok\":true}\u001b[0m")).toBe('{"ok":true}');
  });
});

describe("AgyStreamParser (Antigravity)", () => {
  it("replays real agy output: conversation, tool, text and usage", () => {
    const p = new AgyStreamParser();
    const lines = readFileSync(new URL("./fixtures/antigravity.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean);
    const events = [...lines.flatMap((l) => p.push(l)), ...p.end()];
    expect(events.map((e) => e.type)).toEqual(["session", "tool.start", "tool.end", "text.delta", "text.delta", "usage"]);
    expect(events[0]).toEqual({ type: "session", sessionId: "997c1848-93c2-4aef-b3e4-789fa03d6423" });
    expect(events[1]).toMatchObject({ name: "read_file", category: "read", title: expect.stringMatching(/^Read · .*claude\.err$/) });
    expect(events[2]).toMatchObject({ toolId: (events[1] as { toolId: string }).toolId, isError: false });
    expect(events[5]).toEqual({ type: "usage", usage: { inputTokens: 14017, outputTokens: 525, cacheReadTokens: 9303, durationMs: 6674, apiMs: 6597 } });
  });

  it("reports a failed result and closes tools left open", () => {
    const p = new AgyStreamParser();
    p.push(j({ event: "step_update", step_update: { conversation_id: "c", step_index: 2, state: "ACTIVE", step_type: "tool", tool_info: { name: "run_command", parameters: { CommandLine: "ls" } } } }));
    const failed = p.push(j({ event: "result", result: { status: "ERROR", error: "quota exhausted" } }));
    expect(failed[1]).toEqual({ type: "error", message: "Antigravity: quota exhausted" });
    expect(p.end()).toEqual([{ type: "tool.end", toolId: "c:2", isError: true, output: "Interrupted", unconfirmed: true }]);
  });

  it("reads the `agy models` list", () => {
    const out = "Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n";
    expect(parseAgyModels(out)).toEqual([
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
      { id: "claude-opus-5-5-low", label: "Claude Opus 5.5 (Low)" },
    ]);
  });
});

describe("GeminiStreamParser", () => {
  it("maps init, deltas, tools and stats", () => {
    const p = new GeminiStreamParser();
    const lines = [
      j({ type: "init", timestamp: "t", session_id: "g-1", model: "gemini-2.5-pro" }),
      j({ type: "message", role: "user", content: "hi" }),
      j({ type: "message", role: "assistant", content: "Let me ", delta: true }),
      j({ type: "tool_use", tool_name: "run_shell_command", tool_id: "x1", parameters: { command: "ls -la" } }),
      j({ type: "tool_result", tool_id: "x1", status: "success", output: "total 0" }),
      j({ type: "message", role: "assistant", content: "look.", delta: true }),
      j({ type: "result", status: "success", stats: { input_tokens: 50, output_tokens: 8, duration_ms: 900 } }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events).toEqual([
      { type: "session", sessionId: "g-1", model: "gemini-2.5-pro" },
      { type: "text.delta", text: "Let me " },
      { type: "tool.start", toolId: "x1", name: "run_shell_command", input: { command: "ls -la" }, title: "Run · ls -la", category: "command", diff: undefined },
      { type: "tool.end", toolId: "x1", output: "total 0", isError: false },
      { type: "text.delta", text: "look." },
      { type: "usage", usage: { inputTokens: 50, outputTokens: 8, durationMs: 900 } },
    ]);
  });

  it("reports fatal errors, logs warnings", () => {
    const p = new GeminiStreamParser();
    expect(p.push(j({ type: "error", severity: "warning", message: "slow" }))).toEqual([{ type: "raw", data: "[gemini] slow\n" }]);
    expect(p.push(j({ type: "result", status: "error", error: { type: "Auth", message: "not signed in" } }))[1]).toEqual({
      type: "error",
      message: "Gemini CLI: not signed in",
    });
  });
});

describe("CursorStreamParser", () => {
  it("keeps only real deltas and tracks tool calls", () => {
    const p = new CursorStreamParser();
    const msg = (text: string) => ({ role: "assistant", content: [{ type: "text", text }] });
    const lines = [
      j({ type: "system", subtype: "init", session_id: "cur-1", model: "Claude 4.5 Sonnet" }),
      j({ type: "assistant", message: msg("Reading"), timestamp_ms: 1 }),
      j({ type: "assistant", message: msg("Reading"), timestamp_ms: 2, model_call_id: "mc" }),
      j({ type: "tool_call", subtype: "started", call_id: "c1", tool_call: { readToolCall: { args: { path: "src/a.ts" } } } }),
      j({ type: "tool_call", subtype: "completed", call_id: "c1", tool_call: { readToolCall: { args: { path: "src/a.ts" }, result: { success: { content: "export {}" } } } } }),
      j({ type: "tool_call", subtype: "started", call_id: "c2", tool_call: { shellToolCall: { args: { command: "false" } } } }),
      j({ type: "tool_call", subtype: "completed", call_id: "c2", tool_call: { shellToolCall: { args: { command: "false" }, result: { error: { message: "exit 1" } } } } }),
      j({ type: "assistant", message: msg(" the file.") , timestamp_ms: 3 }),
      j({ type: "assistant", message: msg("Reading the file.") }),
      j({ type: "result", subtype: "success", duration_ms: 1200, result: "Reading the file." }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events.map((e) => e.type)).toEqual(["session", "submitted", "text.delta", "tool.start", "tool.end", "tool.start", "tool.end", "text.delta", "usage"]);
    expect(events[3]).toMatchObject({ name: "readToolCall", category: "read", title: "Read · src/a.ts" });
    expect(events[4]).toMatchObject({ output: "export {}", isError: false });
    expect(events[5]).toMatchObject({ category: "command", title: "Run · false" });
    expect(events[6]).toMatchObject({ output: "exit 1", isError: true });
  });

  it("reads the model list", () => {
    const out = "Available models\n\nauto - Auto\nsonnet-4.5 - Claude 4.5 Sonnet (current)\ngpt-5 - GPT-5\n\nTip: use --model <id>";
    expect(parseCursorModels(out)).toEqual([
      { id: "auto", label: "Auto" },
      { id: "sonnet-4.5", label: "Claude 4.5 Sonnet" },
      { id: "gpt-5", label: "GPT-5" },
    ]);
  });
});

describe("classifyTool", () => {
  it("normalizes the tools of the various agents", () => {
    expect(classifyTool("Bash", { command: "pnpm test" })).toMatchObject({ category: "command", title: "Run · pnpm test" });
    expect(classifyTool("PowerShell", { command: "Get-ChildItem src" })).toMatchObject({ category: "command", title: "Run · Get-ChildItem src" });
    expect(classifyTool("mcp__github__create_issue", {})).toMatchObject({ category: "mcp", title: "MCP · github · create_issue" });
    expect(classifyTool("grep_search", { Query: "TODO" })).toMatchObject({ category: "search" });
    expect(classifyTool("ToolSearch", { query: "select:mcp__yume__chat_ui_guide" })).toEqual({ title: "Find tools", category: "other" });
    expect(classifyTool("NotebookEdit", { notebook_path: "a.ipynb" })).toMatchObject({ category: "edit", title: "Edit · a.ipynb" });
    expect(classifyTool("TaskUpdate", { taskId: "1", status: "completed" })).toEqual({ title: "Plan", category: "plan" });
    expect(classifyTool("TaskList", {})).toEqual({ title: "Plan", category: "read" });
    expect(classifyTool("Unknown", {})).toEqual({ title: "Unknown", category: "other" });
  });

  it("derives a diff from edits", () => {
    const d = classifyTool("Edit", { file_path: "src/a.ts", old_string: "let a = 1;\n", new_string: "const a = 1;\n" });
    expect(d.category).toBe("edit");
    expect(d.diff).toContain("-let a = 1;");
    expect(d.diff).toContain("+const a = 1;");
    expect(classifyTool("write_file", { path: "n.md", content: "# n\n" }).diff).toContain("+# n");
    expect(classifyTool("Edit", { file_path: "C:\\toy\\été.ts", old_string: "a\n", new_string: "" }).diff).toBe("--- a/C:/toy/été.ts\n+++ b/C:/toy/été.ts\n@@ -1,1 +0,0 @@\n-a\n");
    expect(classifyTool("Edit", { file_path: "a.ts", old_string: "foo", new_string: "bar\n" }).diff).toBe("--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-foo\n+bar\n");
  });

  it("numbers the lines of an edit as in its file, before and after it is made", () => {
    const dir = mkdtempSync(join(tmpdir(), "yume-edit-"));
    const file = join(dir, "a.ts");
    const edit = { file_path: file, old_string: "let b = 2;", new_string: "const b = 2;\r\nconst c = 3;" };
    for (const content of ["let a = 1;\r\n\r\nlet b = 2;\r\n", "let a = 1;\n\nconst b = 2;\nconst c = 3;\n"]) {
      writeFileSync(file, content);
      expect(classifyTool("Edit", edit).diff).toMatch(/@@ -3,1 \+3,2 @@\n-let b = 2;\n\+const b = 2;\r?\n\+const c = 3;\n$/);
    }
    // A relative path is not one of the daemon's folder.
    expect(classifyTool("Edit", { file_path: "package.json", old_string: '"scripts"', new_string: '"tasks"' }).diff).toContain("@@ -1,1 +1,1 @@");
    rmSync(dir, { recursive: true });
  });
});

describe("git (output parsing)", () => {
  it("reads porcelain v2 status", () => {
    const out = [
      "# branch.oid abc",
      "# branch.head yume/night-ab12",
      "# branch.upstream origin/main",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb src/a b.ts",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new.ts",
      "old.ts",
      "? notes.md",
      "",
    ].join("\0");
    const s = parseStatusV2(out);
    expect(s).toMatchObject({ branch: "yume/night-ab12", upstream: "origin/main", ahead: 2, behind: 1 });
    expect(s.files).toEqual([
      { path: "src/a b.ts", status: "modified", staged: false, additions: 0, deletions: 0 },
      { path: "new.ts", oldPath: "old.ts", status: "renamed", staged: true, additions: 0, deletions: 0 },
      { path: "notes.md", status: "untracked", staged: false, additions: 0, deletions: 0 },
    ]);
  });

  it("reads numstat -z, renames included", () => {
    expect(parseNumstatZ("3\t1\tsrc/a.ts\0" + "-\t-\timg.png\0" + "2\t0\t\0old.ts\0new.ts\0")).toEqual([
      ["src/a.ts", 3, 1],
      ["img.png", 0, 0],
      ["new.ts", 2, 0],
    ]);
  });
});
