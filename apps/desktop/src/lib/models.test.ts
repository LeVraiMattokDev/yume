import { describe, expect, it } from "vitest";
import { compactModel } from "./models.ts";

describe("model name beside its agent", () => {
  it("drops the vendor word the agent already says", () => {
    expect(compactModel("Claude Code", "Claude Opus 5.5")).toBe("Opus 5.5");
    expect(compactModel("Claude Code", "Claude Fable 5.2")).toBe("Fable 5.2");
    expect(compactModel("claude code", "CLAUDE Haiku 5.5")).toBe("Haiku 5.5");
  });

  it("keeps the whole name when the rest would not read as one", () => {
    expect(compactModel("Gemini CLI", "Gemini 4 Neon")).toBe("Gemini 4 Neon");
    expect(compactModel("Claude Code", "Claude")).toBe("Claude");
    expect(compactModel("Claude Code", "Claude ")).toBe("Claude ");
  });

  it("leaves other vendors and plain names alone", () => {
    expect(compactModel("Codex", "GPT 6.3 Astra")).toBe("GPT 6.3 Astra");
    expect(compactModel("Cursor Agent", "Claude Sonnet 5.5")).toBe("Claude Sonnet 5.5");
    expect(compactModel("Antigravity", "Gemini Pro Orchestrator")).toBe("Gemini Pro Orchestrator");
    expect(compactModel("Dream (demo)", "Moon")).toBe("Moon");
    expect(compactModel("", "Default")).toBe("Default");
  });
});
