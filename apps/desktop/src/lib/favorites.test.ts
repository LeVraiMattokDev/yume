import { describe, expect, it } from "vitest";
import type { ProviderInfo } from "@yume/protocol";
import { favoriteEntries, isFavorite, toggleFavorite } from "./favorites.ts";

const provider = (id: string, models: ProviderInfo["models"], state: "ready" | "missing" = "ready") =>
  ({ id, label: id, command: id, models, defaultModel: null, capabilities: { resume: true, mcp: true, interactiveApproval: true, images: true }, availability: { state } }) as ProviderInfo;

const claude = provider("claude-code", [
  { id: "claude-opus-5-6", label: "Opus 5.6", alias: "opus" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
]);
const codex = provider("codex", [{ id: "", label: "Default" }]);
const [opus, haiku] = claude.models as [ProviderInfo["models"][number], ProviderInfo["models"][number]];

describe("favorite models", () => {
  it("pins and unpins, in order, across agents", () => {
    let list = toggleFavorite([], codex, codex.models[0]!);
    list = toggleFavorite(list, claude, haiku);
    expect(list).toEqual([
      { providerId: "codex", model: "" },
      { providerId: "claude-code", model: "claude-haiku-5-5" },
    ]);
    expect(favoriteEntries(list, [claude, codex]).map((e) => e.model.label)).toEqual(["Default", "Haiku 5.5"]);
    expect(toggleFavorite(list, codex, codex.models[0]!)).toEqual([{ providerId: "claude-code", model: "claude-haiku-5-5" }]);
  });

  it("combines pins for a resolved default and its exact model within each provider", () => {
    const model = { id: "gpt-6.3-astra", label: "GPT-6.3-Astra" };
    const agent = provider("codex", [{ id: "", label: "Default", resolved: model.id }, model]);
    const other = provider("other", [{ ...model }]);
    const pins = [
      { providerId: "codex", model: "" },
      { providerId: "codex", model: model.id },
      { providerId: "other", model: model.id },
    ];
    expect(favoriteEntries(pins, [agent, other]).map((e) => e.provider.id)).toEqual(["codex", "other"]);
    expect(isFavorite([pins[0]!], agent, model)).toBe(true);
    expect(toggleFavorite(pins, agent, model)).toEqual([pins[2]]);
  });

  it("follows an alias to the model it names, once", () => {
    const list = [
      { providerId: "claude-code", model: "opus" },
      { providerId: "claude-code", model: "claude-opus-5-6" },
    ];
    expect(isFavorite(list, claude, opus)).toBe(true);
    expect(favoriteEntries(list, [claude])).toHaveLength(1);
    expect(toggleFavorite(list, claude, opus)).toEqual([]);
  });

  it("hides a model that is gone or whose agent is missing, without forgetting it", () => {
    const list = [
      { providerId: "claude-code", model: "claude-opus-4" },
      { providerId: "codex", model: "" },
    ];
    expect(favoriteEntries(list, [claude, provider("codex", codex.models, "missing")])).toEqual([]);
    expect(toggleFavorite(list, claude, haiku)).toHaveLength(3);
  });
});
