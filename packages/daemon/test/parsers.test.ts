import { describe, expect, it } from "vitest";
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
      { type: "tool.start", toolId: "t1", name: "Read", title: "Lecture · /a/b.ts", input: { file_path: "/a/b.ts" } },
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
