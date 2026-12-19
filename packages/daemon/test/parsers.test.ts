import { readFileSync } from "node:fs";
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
  it("extrait session, deltas, outils et usage sans doubler le texte streamé", () => {
    const p = new ClaudeStreamParser();
    const lines = [
      j({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5" }),
      j({ type: "stream_event", event: { type: "message_start", message: { id: "m1" } } }),
      j({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Bon" } } }),
      j({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "jour" } } }),
      j({
        type: "assistant",
        message: {
          id: "m1",
          content: [
            { type: "text", text: "Bonjour" },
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
      { type: "text.delta", text: "Bon" },
      { type: "text.delta", text: "jour" },
      { type: "tool.start", toolId: "t1", name: "Read", title: "Lecture · /a/b.ts", category: "read", diff: undefined, input: { file_path: "/a/b.ts" } },
      { type: "tool.end", toolId: "t1", output: "ok", isError: false },
      { type: "usage", usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01, durationMs: undefined } },
    ]);
  });

  it("garde le texte d'un message non streamé et signale les erreurs", () => {
    const p = new ClaudeStreamParser();
    expect(p.push(j({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "Salut" }] } }))).toEqual([
      { type: "text", text: "Salut" },
    ]);
    const err = p.push(j({ type: "result", subtype: "error_max_turns", is_error: true, result: "" }));
    expect(err.at(-1)).toEqual({ type: "error", message: "Claude Code : error_max_turns" });
  });
});

describe("CodexJsonParser", () => {
  it("traduit thread, commandes, message et usage", () => {
    const p = new CodexJsonParser();
    const lines = [
      j({ type: "thread.started", thread_id: "th-9" }),
      j({ type: "turn.started" }),
      j({ type: "item.started", item: { id: "i1", type: "command_execution", command: "ls", status: "in_progress" } }),
      j({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "ls", aggregated_output: "a\nb", exit_code: 0, status: "completed" } }),
      j({ type: "item.completed", item: { id: "i2", type: "agent_message", text: "Fini." } }),
      j({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 20 } }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events.map((e) => e.type)).toEqual(["session", "tool.start", "tool.end", "text", "usage"]);
    expect(events[2]).toMatchObject({ toolId: "i1", output: "a\nb", isError: false });
    expect(events[3]).toEqual({ type: "text", text: "Fini." });
  });

  it("remonte turn.failed comme erreur", () => {
    const p = new CodexJsonParser();
    expect(p.push(j({ type: "turn.failed", error: { message: "quota" } }))).toEqual([{ type: "error", message: "quota" }]);
  });
});

describe("LineSplitter", () => {
  it("recolle les fragments et retire les \\r", () => {
    const out: string[] = [];
    const s = new LineSplitter((l) => out.push(l));
    s.push('{"a":');
    s.push("1}\r\n{\"b\"");
    s.push(":2}\n");
    s.push("fin");
    s.flush();
    expect(out).toEqual(['{"a":1}', '{"b":2}', "fin"]);
  });

  it("retire les séquences ANSI", () => {
    expect(stripAnsi("\u001b[32m{\"ok\":true}\u001b[0m")).toBe('{"ok":true}');
  });
});

describe("AgyStreamParser (Antigravity)", () => {
  it("rejoue une vraie sortie d'agy : conversation, outil, texte et usage", () => {
    const p = new AgyStreamParser();
    const lines = readFileSync(new URL("./fixtures/antigravity.jsonl", import.meta.url), "utf8").split("\n").filter(Boolean);
    const events = [...lines.flatMap((l) => p.push(l)), ...p.end()];
    expect(events.map((e) => e.type)).toEqual(["session", "tool.start", "tool.end", "text.delta", "text.delta", "usage"]);
    expect(events[0]).toEqual({ type: "session", sessionId: "997c1848-93c2-4aef-b3e4-789fa03d6423" });
    expect(events[1]).toMatchObject({ name: "read_file", category: "read", title: expect.stringMatching(/^Lecture · .*claude\.err$/) });
    expect(events[2]).toMatchObject({ toolId: (events[1] as { toolId: string }).toolId, isError: false });
    expect(events[5]).toEqual({ type: "usage", usage: { inputTokens: 14017, outputTokens: 306, durationMs: 6674 } });
  });

  it("signale un résultat en échec et ferme les outils restés ouverts", () => {
    const p = new AgyStreamParser();
    p.push(j({ event: "step_update", step_update: { conversation_id: "c", step_index: 2, state: "ACTIVE", step_type: "tool", tool_info: { name: "run_command", parameters: { CommandLine: "ls" } } } }));
    const failed = p.push(j({ event: "result", result: { status: "ERROR", error: "quota épuisé" } }));
    expect(failed[1]).toEqual({ type: "error", message: "Antigravity : quota épuisé" });
    expect(p.end()).toEqual([{ type: "tool.end", toolId: "c:2", isError: true, output: "Interrompu" }]);
  });

  it("lit la liste de `agy models`", () => {
    const out = "Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n";
    expect(parseAgyModels(out)).toEqual([
      { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
      { id: "claude-opus-5-5-low", label: "Claude Opus 5.5 (Low)" },
    ]);
  });
});

describe("GeminiStreamParser", () => {
  it("traduit init, deltas, outils et statistiques", () => {
    const p = new GeminiStreamParser();
    const lines = [
      j({ type: "init", timestamp: "t", session_id: "g-1", model: "gemini-2.5-pro" }),
      j({ type: "message", role: "user", content: "salut" }),
      j({ type: "message", role: "assistant", content: "Je ", delta: true }),
      j({ type: "tool_use", tool_name: "run_shell_command", tool_id: "x1", parameters: { command: "ls -la" } }),
      j({ type: "tool_result", tool_id: "x1", status: "success", output: "total 0" }),
      j({ type: "message", role: "assistant", content: "regarde.", delta: true }),
      j({ type: "result", status: "success", stats: { input_tokens: 50, output_tokens: 8, duration_ms: 900 } }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events).toEqual([
      { type: "session", sessionId: "g-1", model: "gemini-2.5-pro" },
      { type: "text.delta", text: "Je " },
      { type: "tool.start", toolId: "x1", name: "run_shell_command", input: { command: "ls -la" }, title: "Commande · ls -la", category: "command", diff: undefined },
      { type: "tool.end", toolId: "x1", output: "total 0", isError: false },
      { type: "text.delta", text: "regarde." },
      { type: "usage", usage: { inputTokens: 50, outputTokens: 8, durationMs: 900 } },
    ]);
  });

  it("remonte les erreurs fatales, journalise les avertissements", () => {
    const p = new GeminiStreamParser();
    expect(p.push(j({ type: "error", severity: "warning", message: "lent" }))).toEqual([{ type: "raw", data: "[gemini] lent\n" }]);
    expect(p.push(j({ type: "result", status: "error", error: { type: "Auth", message: "non connecté" } }))[1]).toEqual({
      type: "error",
      message: "Gemini CLI : non connecté",
    });
  });
});

describe("CursorStreamParser", () => {
  it("ne garde que les vrais deltas et suit les appels d'outils", () => {
    const p = new CursorStreamParser();
    const msg = (text: string) => ({ role: "assistant", content: [{ type: "text", text }] });
    const lines = [
      j({ type: "system", subtype: "init", session_id: "cur-1", model: "Claude 4.5 Sonnet" }),
      j({ type: "assistant", message: msg("Je lis"), timestamp_ms: 1 }),
      j({ type: "assistant", message: msg("Je lis"), timestamp_ms: 2, model_call_id: "mc" }),
      j({ type: "tool_call", subtype: "started", call_id: "c1", tool_call: { readToolCall: { args: { path: "src/a.ts" } } } }),
      j({ type: "tool_call", subtype: "completed", call_id: "c1", tool_call: { readToolCall: { args: { path: "src/a.ts" }, result: { success: { content: "export {}" } } } } }),
      j({ type: "tool_call", subtype: "started", call_id: "c2", tool_call: { shellToolCall: { args: { command: "false" } } } }),
      j({ type: "tool_call", subtype: "completed", call_id: "c2", tool_call: { shellToolCall: { args: { command: "false" }, result: { error: { message: "exit 1" } } } } }),
      j({ type: "assistant", message: msg(" le fichier.") , timestamp_ms: 3 }),
      j({ type: "assistant", message: msg("Je lis le fichier.") }),
      j({ type: "result", subtype: "success", duration_ms: 1200, result: "Je lis le fichier." }),
    ];
    const events = lines.flatMap((l) => p.push(l));
    expect(events.map((e) => e.type)).toEqual(["session", "text.delta", "tool.start", "tool.end", "tool.start", "tool.end", "text.delta", "usage"]);
    expect(events[2]).toMatchObject({ name: "readToolCall", category: "read", title: "Lecture · src/a.ts" });
    expect(events[3]).toMatchObject({ output: "export {}", isError: false });
    expect(events[4]).toMatchObject({ category: "command", title: "Commande · false" });
    expect(events[5]).toMatchObject({ output: "exit 1", isError: true });
  });

  it("lit la liste de modèles", () => {
    const out = "Available models\n\nauto - Auto\nsonnet-4.5 - Claude 4.5 Sonnet (current)\ngpt-5 - GPT-5\n\nTip: use --model <id>";
    expect(parseCursorModels(out)).toEqual([
      { id: "auto", label: "Auto" },
      { id: "sonnet-4.5", label: "Claude 4.5 Sonnet" },
      { id: "gpt-5", label: "GPT-5" },
    ]);
  });
});

describe("classifyTool", () => {
  it("normalise les outils des différents agents", () => {
    expect(classifyTool("Bash", { command: "pnpm test" })).toMatchObject({ category: "command", title: "Commande · pnpm test" });
    expect(classifyTool("mcp__github__create_issue", {})).toMatchObject({ category: "mcp", title: "MCP · github · create_issue" });
    expect(classifyTool("grep_search", { Query: "TODO" })).toMatchObject({ category: "search" });
    expect(classifyTool("Inconnu", {})).toEqual({ title: "Inconnu", category: "other" });
  });

  it("déduit un diff des éditions", () => {
    const d = classifyTool("Edit", { file_path: "src/a.ts", old_string: "let a = 1;\n", new_string: "const a = 1;\n" });
    expect(d.category).toBe("edit");
    expect(d.diff).toContain("-let a = 1;");
    expect(d.diff).toContain("+const a = 1;");
    expect(classifyTool("write_file", { path: "n.md", content: "# n\n" }).diff).toContain("+# n");
  });
});

describe("git (analyse des sorties)", () => {
  it("lit le statut porcelain v2", () => {
    const out = [
      "# branch.oid abc",
      "# branch.head yume/nuit-ab12",
      "# branch.upstream origin/main",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb src/a b.ts",
      "2 R. N... 100644 100644 100644 aaa bbb R100 neuf.ts",
      "vieux.ts",
      "? notes.md",
      "",
    ].join("\0");
    const s = parseStatusV2(out);
    expect(s).toMatchObject({ branch: "yume/nuit-ab12", upstream: "origin/main", ahead: 2, behind: 1 });
    expect(s.files).toEqual([
      { path: "src/a b.ts", status: "modified", staged: false, additions: 0, deletions: 0 },
      { path: "neuf.ts", oldPath: "vieux.ts", status: "renamed", staged: true, additions: 0, deletions: 0 },
      { path: "notes.md", status: "untracked", staged: false, additions: 0, deletions: 0 },
    ]);
  });

  it("lit numstat -z, renommages compris", () => {
    expect(parseNumstatZ("3\t1\tsrc/a.ts\0" + "-\t-\timg.png\0" + "2\t0\t\0vieux.ts\0neuf.ts\0")).toEqual([
      ["src/a.ts", 3, 1],
      ["img.png", 0, 0],
      ["neuf.ts", 2, 0],
    ]);
  });
});
