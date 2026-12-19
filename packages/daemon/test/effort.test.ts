import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { effectiveEffort } from "@yume/protocol";
import { MIGRATIONS, openDb } from "../src/db/index.ts";
import { parseAgyModels } from "../src/providers/antigravity.ts";
import { ClaudeCodeProvider } from "../src/providers/claude-code.ts";
import type { Invocation } from "../src/providers/cli-provider.ts";
import { parseCodexModels } from "../src/providers/codex.ts";
import { commonEfforts, groupEffortVariants } from "../src/providers/models.ts";
import { exactModels } from "../src/providers/registry.ts";
import type { TurnContext } from "../src/providers/types.ts";

describe("effective effort", () => {
  it("keeps an offered level, falls back to the closest one, never invents one", () => {
    const claude = ["low", "medium", "high", "xhigh", "max"];
    expect(effectiveEffort("xhigh", claude)).toBe("xhigh");
    expect(effectiveEffort(null, claude)).toBeNull();
    expect(effectiveEffort("high", undefined)).toBeNull();
    expect(effectiveEffort("high", [])).toBeNull();
    // Antigravity Claude Opus: low, medium, high.
    expect(effectiveEffort("max", ["low", "medium", "high"])).toBe("high");
    expect(effectiveEffort("minimal", ["low", "medium", "high"])).toBe("low");
    expect(effectiveEffort("ultra", ["low", "medium", "high", "xhigh", "max"])).toBe("max");
    // Levels off the ladder only match exactly.
    expect(effectiveEffort("persistent", ["low", "persistent"])).toBe("persistent");
    expect(effectiveEffort("persistent", claude)).toBeNull();
  });
});

describe("effort levels per agent", () => {
  it("Antigravity: one model per level becomes one model with its levels", () => {
    const listed = parseAgyModels(
      [
        "Fetching available models...",
        "gemini-4-neon-high\tGemini Neon (High)",
        "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
        "gemini-4-neon-medium\tGemini Neon (Medium)",
        "gemini-4-neon-low\tGemini Neon (Low)",
        "gemini-pro-orchestrator\tOrchestrator (Carbon)",
        "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
        "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
        "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
        "lone-model-high\tLone Model (High)",
      ].join("\n"),
    );
    expect(groupEffortVariants(listed)).toEqual([
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high"] },
      // A single level is not a choice: the model stays as listed.
      { id: "lone-model-high", label: "Lone Model (High)" },
    ]);
  });

  it("Codex: the levels each model advertises", () => {
    const cache = JSON.stringify({
      models: [
        { slug: "gpt-6.3-astra", display_name: "GPT-6.3-Astra", visibility: "list", supported_reasoning_levels: [{ effort: "low" }, { effort: "xhigh" }, { effort: "persistent" }] },
        { slug: "codex-auto-review", visibility: "hide", supported_reasoning_levels: [{ effort: "low" }] },
        { slug: "gpt-old", visibility: "list" },
      ],
    });
    expect(parseCodexModels(cache)).toEqual([
      { id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["low", "xhigh", "persistent"] },
      { id: "gpt-old", label: "gpt-old" },
    ]);
  });

  it("default model: levels of the model it ran, else the levels every model shares", () => {
    const listed = [
      { id: "", label: "Default model" },
      { id: "a", label: "A 1", efforts: ["low", "medium", "high"] },
      { id: "b", label: "B 1", efforts: ["medium", "high", "max"] },
    ];
    expect(commonEfforts(listed.slice(1))).toEqual(["medium", "high"]);
    expect(exactModels(listed, [], {})[0]).toMatchObject({ id: "", efforts: ["medium", "high"] });
    expect(exactModels(listed, [], { "": "b" })[0]).toMatchObject({ id: "", efforts: ["medium", "high", "max"] });
    // Levels an ACP session offered fill the gaps; an empty list means none.
    const learned = exactModels([{ id: "", label: "Default model" }, { id: "c", label: "C 1" }, { id: "d", label: "D 1" }], [], {}, { "": ["low"], d: [] });
    expect(learned).toEqual([
      { id: "", label: "Default model", efforts: ["low"] },
      { id: "c", label: "C 1" },
      { id: "d", label: "D 1" },
    ]);
  });

  it("Claude Code: `--effort` with the level, nothing without one", () => {
    const claude = new ClaudeCodeProvider("pipe");
    expect(claude.descriptor.models.every((m) => m.efforts?.join() === "low,medium,high,xhigh,max")).toBe(true);
    const build = (effort: string | null) =>
      (claude as unknown as { buildInvocation(ctx: TurnContext, promptInArgs: boolean): Invocation }).buildInvocation(
        {
          threadId: "t",
          turnId: "u",
          cwd: tmpdir(),
          prompt: "hi",
          model: "opus",
          mode: "auto-accept-edits",
          effort,
          sessionId: null,
          mcpServers: [],
          attachments: [],
          yumeMcp: null,
          scratchDir: tmpdir(),
          requestApproval: async () => "deny",
          signal: new AbortController().signal,
          emit: () => {},
        },
        false,
      ).args;
    const args = build("xhigh");
    expect(args.slice(args.indexOf("--effort"), args.indexOf("--effort") + 2)).toEqual(["--effort", "xhigh"]);
    expect(build(null)).not.toContain("--effort");
  });
});

describe("database v4", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-effort-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("adds the effort column and splits Antigravity per-level models", () => {
    const path = join(dir, "v3.sqlite");
    const old = new Database(path);
    for (const sql of MIGRATIONS.slice(0, 3)) old.exec(sql);
    old.pragma("user_version = 3");
    old.exec("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'P', '/tmp', 0, 0)");
    const insert = old.prepare("INSERT INTO threads (id, project_id, title, provider_id, model, created_at, updated_at) VALUES (?, 'p', 'T', ?, ?, 0, 0)");
    insert.run("a", "antigravity", "gemini-4-neon-xhigh");
    insert.run("b", "antigravity", "claude-opus-5-5-high");
    insert.run("c", "antigravity", "gemini-pro-orchestrator");
    insert.run("d", "codex", "gpt-6-high");
    insert.run("e", "antigravity", null);
    old.close();

    const { sqlite } = openDb(path);
    const rows = sqlite.prepare("SELECT id, model, effort FROM threads ORDER BY id").all();
    expect(rows).toEqual([
      { id: "a", model: "gemini-4-neon", effort: "xhigh" },
      { id: "b", model: "claude-opus-5-5", effort: "high" },
      { id: "c", model: "gemini-pro-orchestrator", effort: null },
      { id: "d", model: "gpt-6-high", effort: null },
      { id: "e", model: null, effort: null },
    ]);
    sqlite.close();
  });
});
