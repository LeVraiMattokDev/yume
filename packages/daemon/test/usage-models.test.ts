import { codexConfiguredModel } from "../src/providers/codex.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.ts";
import { claudeQuota } from "../src/providers/claude-code.ts";
import { codexQuota } from "../src/providers/codex-app-server.ts";
import { acpModels, prettyModelId, versionOf, withVersion } from "../src/providers/models.ts";
import { exactModels } from "../src/providers/registry.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { agyQuota } from "../src/usage.ts";

describe("exact model names", () => {
  it("turns model ids into names with their version", () => {
    expect(prettyModelId("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(prettyModelId("claude-fable-5-2")).toBe("Claude Fable 5.2");
    expect(prettyModelId("claude-sonnet-5-6-20270115")).toBe("Claude Sonnet 5.6");
    expect(prettyModelId("gpt-6.3-astra")).toBe("GPT 6.3 Astra");
    expect(versionOf("gemini-4-neon-high")).toBe("4");
    expect(versionOf("claude-haiku-5-5")).toBe("5.5");
    expect(versionOf("gemini-helium-high")).toBeNull();
  });

  it("adds the version to labels that lack it, and only then", () => {
    expect(withVersion("gemini-4-neon-high", "Gemini Neon (High)")).toBe("Gemini 4 Neon (High)");
    expect(withVersion("gemini-helium-high", "Gemini Helium (High)")).toBe("Gemini Helium (High)");
    expect(withVersion("gpt-6.3-astra", "GPT-6.3-Astra")).toBe("GPT-6.3-Astra");
  });

  it("follows what the CLI reported for aliases and defaults", () => {
    const listed = [
      { id: "", label: "Default model" },
      { id: "opus", label: "Claude Opus 5.5", resolved: "claude-opus-5-5" },
      { id: "sonnet", label: "Claude Sonnet 5.5", resolved: "claude-sonnet-5-5" },
    ];
    const models = exactModels(listed, [{ id: "gemini-4-carbon", label: "Gemini Carbon" }], { opus: "claude-opus-5-6", "": "gemini-4-neon-high" });
    expect(models.map((m) => m.label)).toEqual(["Default model", "Claude Opus 5.6", "Claude Sonnet 5.5", "Gemini 4 Carbon"]);
    expect(models[0]).toMatchObject({ hint: "Gemini 4 Neon High", resolved: "gemini-4-neon-high" });
  });

  it("reads the models an ACP agent announces", () => {
    const session = { models: { currentModelId: "a", availableModels: [{ modelId: "gemini-4-pro", name: "Gemini Pro" }, { modelId: "x" }, { name: "no id" }] } };
    expect(acpModels(session)).toEqual([
      { id: "gemini-4-pro", label: "Gemini 4 Pro" },
      { id: "x", label: "X" },
    ]);
    expect(acpModels({})).toEqual([]);
    const described = (description: string) => acpModels({ models: { availableModels: [{ modelId: "m", name: "M", description }] } })[0]?.hint;
    expect(["Fast", " For hard tasks ", "mistral-large-4-0", ""].map(described)).toEqual(["Fast", "For hard tasks", undefined, undefined]);
  });
});

describe("subscription limits, as each CLI reports them", () => {
  it("Claude Code rate_limit_event", () => {
    const quota = claudeQuota(
      {
        status: "allowed",
        resetsAt: 1797694800,
        rateLimitType: "five_hour",
        unifiedWindows: {
          seven_day: { utilization: 0.06, resetsAt: 1798275600, status: "allowed" },
          five_hour: { utilization: 0.34, resetsAt: 1797694800, status: "allowed" },
        },
      },
      null,
      1,
    );
    expect(quota).toEqual({
      groups: [
        {
          name: null,
          windows: [
            { kind: "5h", usedFraction: 0.34, resetsAt: 1797694800_000 },
            { kind: "week", usedFraction: 0.06, resetsAt: 1798275600_000 },
          ],
        },
      ],
      plan: null,
      checkedAt: 1,
    });
    expect(claudeQuota({ status: "allowed" })).toBeNull();
  });

  it("names a model's own limit once a turn counts toward it", () => {
    const dir = mkdtempSync(join(tmpdir(), "yume-quota-"));
    const { sqlite, db } = openDb(join(dir, "test.sqlite"));
    try {
      const settings = new SettingsService(new Store(db));
      const unifiedWindows = { seven_day: { utilization: 0.26, resetsAt: 1798275600 } };
      const scope = { utilization: 0.02, resets_at: 1798275600, at_limit: false };
      const read = (usageScopes: unknown, model: string) => {
        settings.recordQuota("claude-code", claudeQuota({ unifiedWindows, usageScopes }, model)!);
        return settings.quota("claude-code")!.groups[0]!.windows[1];
      };
      expect(read({ others: { abc: scope } }, "claude-opus-5-6")).toMatchObject({ kind: "week", usedFraction: 0.02, scope: { id: "abc", name: null } });
      expect(read({ claimed: { usage_scope: "abc", ...scope }, others: {} }, "claude-fable-5-2")?.scope).toEqual({ id: "abc", name: "Fable" });
      expect(read({ others: { abc: scope } }, "claude-opus-5-6")?.scope).toEqual({ id: "abc", name: "Fable" });
      // Two models on the same limit: both names, whichever ran last.
      expect(read({ claimed: { usage_scope: "abc", ...scope }, others: {} }, "claude-mythos-5-2")?.scope?.name).toBe("Fable, Mythos");
    } finally {
      sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Codex account/rateLimits/read", () => {
    const quota = codexQuota(
      {
        primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: 1797695691 },
        secondary: { usedPercent: 22, windowDurationMins: 10080, resetsAt: 1798054622 },
        planType: "plus",
      },
      1,
    );
    expect(quota?.plan).toBe("plus");
    expect(quota?.groups[0]?.windows).toEqual([
      { id: "primary", kind: "5h", usedFraction: 0.01, resetsAt: 1797695691_000, durationMs: 18_000_000 },
      { id: "secondary", kind: "week", usedFraction: 0.22, resetsAt: 1798054622_000, durationMs: 604_800_000 },
    ]);
  });

  it("agy usage --json", () => {
    const json = JSON.stringify({
      command: {
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { window: "weekly", remaining_fraction: 0.9, reset_time: "2026-12-22T17:20:24Z" },
                { window: "5h", remaining_fraction: 0.95, reset_time: "2026-12-19T15:56:10Z" },
              ],
            },
            { name: "Claude and GPT models", buckets: [{ window: "weekly", remaining_fraction: 1, reset_time: "" }] },
          ],
        },
      },
    });
    const quota = agyQuota(json, 1);
    expect(quota?.groups.map((g) => g.name)).toEqual(["Gemini Models", "Claude and GPT models"]);
    expect(quota?.groups[0]?.windows[0]).toEqual({ id: "5h", kind: "5h", usedFraction: expect.closeTo(0.05, 5), resetsAt: Date.parse("2026-12-19T15:56:10Z") });
    expect(quota?.groups[1]?.windows[0]).toEqual({ id: "weekly", kind: "week", usedFraction: 0, resetsAt: null });
    expect(agyQuota("not json")).toBeNull();
  });
});

it("reads only the root Codex model outside profiles", () => {
  expect(codexConfiguredModel('model = "gpt-test" # selected\r\n[projects.foo]\nmodel = "other"')).toBe("gpt-test");
  expect(codexConfiguredModel('[profiles.dev]\nmodel = "other"')).toBeUndefined();
  expect(codexConfiguredModel('profile = "dev"\nmodel = "other"')).toBeUndefined();
});
