import { describe, expect, it } from "vitest";
import { compactModel, pickerModel, pickerModels } from "./models.ts";

describe("model picker", () => {
  const astra = { id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["high"] };
  const configured = { id: "", label: "Default", resolved: astra.id };

  it("shows the explicit Codex model once and keeps the configured selection checked", () => {
    const models = [configured, astra, { ...astra }];
    expect(pickerModels(models)).toEqual([astra]);
    expect(pickerModel(models, "")).toBe(astra);
    expect(pickerModel(models, astra.id)).toBe(astra);
    expect(pickerModels([astra, configured])).toEqual([astra]);
  });

  it("keeps distinct ids with identical labels and defaults without a matching entry", () => {
    const models = [configured, { ...astra, id: "GPT-6.3-Astra" }, { ...astra, id: astra.id + "-preview" }];
    expect(pickerModels(models)).toEqual(models);
    expect(pickerModels([{ id: "", label: "Default" }, astra])).toHaveLength(2);
  });
});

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
