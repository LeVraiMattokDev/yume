import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "@yume/protocol";
import { en } from "../i18n/en.ts";
import { aimsAt, contenderName, modelLabel } from "./ModelPicker.tsx";

const pane = { left: 200, top: 0, bottom: 300 };

describe("modelLabel", () => {
  const vibe = (fallback: object) => [{ id: "mistral-vibe", label: "Mistral Vibe CLI", models: [{ id: "", label: "Default model", ...fallback }] }] as ProviderInfo[];
  const chosen = { providerId: "mistral-vibe", model: null };

  it("names the default model once the agent told it", () => {
    expect(modelLabel(vibe({}), chosen, en).model).toBe(en.welcome.configured);
    expect(modelLabel(vibe({ hint: "Mistral Large 4", resolved: "mistral-large-4-0" }), chosen, en).model).toBe("Mistral Large 4");
    expect(modelLabel(vibe({ hint: "config.toml" }), chosen, en).model).toBe(en.welcome.configured);
  });
});

describe("contenderName", () => {
  const agents = [
    { id: "claude-code", label: "Claude Code", defaultModel: "claude-sonnet-5-5", models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }] },
    { id: "gemini", label: "Gemini CLI", models: [{ id: "", label: "Default model" }] },
    { id: "codex", label: "Codex", models: [{ id: "", label: "Default model", hint: "GPT-6.3 Codex", resolved: "gpt-6.3-codex" }] },
    { id: "mistral-vibe", label: "Mistral Vibe CLI", models: [{ id: "", label: "Default model", hint: "Mistral Large 4", resolved: "mistral-large-4-0" }] },
    { id: "cursor", label: "Cursor", models: [{ id: "", label: "Default model", hint: "config.toml" }] },
  ] as ProviderInfo[];

  it("is the model, a resolved default, or the agent when none is known", () => {
    expect(contenderName(agents, { providerId: "claude-code", model: "claude-opus-5-5" }, en)).toBe("Opus 5.5");
    expect(contenderName(agents, { providerId: "claude-code", model: null }, en)).toBe("Sonnet 5.5");
    expect(contenderName(agents, { providerId: "codex", model: null }, en)).toBe("GPT-6.3 Codex");
    expect(contenderName(agents, { providerId: "mistral-vibe", model: null }, en)).toBe("Large 4");
    expect(contenderName(agents, { providerId: "gemini", model: null }, en)).toBe("Gemini CLI");
    expect(contenderName(agents, { providerId: "cursor", model: "" }, en)).toBe("Cursor");
  });
});

describe("aimsAt", () => {
  it("is true when the pointer heads right, toward the models column", () => {
    expect(aimsAt({ x: 100, y: 50 }, { x: 110, y: 58 }, pane)).toBe(true);
    expect(aimsAt({ x: 100, y: 250 }, { x: 110, y: 240 }, pane)).toBe(true);
  });
  it("is false when the pointer moves left, straight down, or steeply out of the triangle", () => {
    expect(aimsAt({ x: 110, y: 50 }, { x: 100, y: 50 }, pane)).toBe(false);
    expect(aimsAt({ x: 100, y: 50 }, { x: 100, y: 80 }, pane)).toBe(false);
    expect(aimsAt({ x: 100, y: 50 }, { x: 101, y: 90 }, pane)).toBe(false);
  });
  it("is false once the pointer is already over the models", () => {
    expect(aimsAt({ x: 190, y: 50 }, { x: 205, y: 50 }, pane)).toBe(false);
  });
});
