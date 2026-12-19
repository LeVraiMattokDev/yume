import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { MIGRATIONS, openDb } from "../src/db/index.ts";
import { estimateCost, modelLabel, officialModel, priceOf } from "../src/pricing.ts";
import { ClaudeStreamParser } from "../src/providers/claude-code.ts";
import { CodexItemMapper } from "../src/providers/codex-app-server.ts";
import { CodexJsonParser } from "../src/providers/codex.ts";
import { GeminiStreamParser } from "../src/providers/gemini.ts";
import type { ProviderRegistry } from "../src/providers/registry.ts";
import { readModelUsage, readTokens } from "../src/providers/tokens.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { UsageService } from "../src/usage.ts";

const j = (o: unknown) => JSON.stringify(o) + "\n";
const DAY = 86_400_000;

describe("model names", () => {
  it("finds the official model behind the names agents write", () => {
    expect(officialModel("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(officialModel("Claude Opus 5.5")).toBe("claude-opus-5-5");
    expect(officialModel("claude-opus-5-5-20270101")).toBe("claude-opus-5-5");
    expect(officialModel("us.anthropic.claude-sonnet-5-5-v1:0")).toBe("claude-sonnet-5-5");
    expect(officialModel("claude-opus-4-6[1m]")).toBe("claude-opus-4-6");
    expect(officialModel("claude-opus-4-5@20251101")).toBe("claude-opus-4-5");
    expect(officialModel("sonnet-4.5-thinking")).toBe("claude-sonnet-4-5");
    expect(officialModel("claude-4-5-sonnet")).toBe("claude-sonnet-4-5");
    expect(officialModel("opus")).toBe("claude-opus-5-5");
    expect(officialModel("GPT 6.3 Astra")).toBe("gpt-6.3-astra");
    expect(officialModel("openai/gpt-6.3-astra-2026-11-02")).toBe("gpt-6.3-astra");
    expect(officialModel("gpt-5.3-codex")).toBe("gpt-5.3-codex");
    expect(officialModel("Gemini 4 Neon (High)")).toBe("gemini-4-neon");
    expect(officialModel("gemini-4-neon-xhigh")).toBe("gemini-4-neon");
    expect(officialModel("models/gemini-3.1-pro-preview")).toBe("gemini-3.1-pro-preview");
  });

  it("keeps distinct models apart and knows when it does not know", () => {
    expect(officialModel("gpt-5.4-mini")).toBe("gpt-5.4-mini");
    expect(officialModel("gpt-5.4")).toBe("gpt-5.4");
    expect(officialModel("gpt-6-high")).toBeNull();
    expect(officialModel("gemini-pro-orchestrator")).toBeNull();
    expect(officialModel("claude-opus-5-5-fast")).toBeNull();
    expect(officialModel("kimi-k3")).toBeNull();
    expect(officialModel("")).toBeNull();
    expect(officialModel(null)).toBeNull();
  });

  it("labels models with their exact version", () => {
    expect(modelLabel("claude-opus-5-5-20270101")).toBe("Claude Opus 5.5");
    expect(modelLabel("gpt-6.3-astra")).toBe("GPT 6.3 Astra");
    expect(modelLabel("kimi-k3")).toBe("Kimi K3");
  });
});

describe("API equivalent", () => {
  it("prices every kind of token", () => {
    // Claude Opus 5.5: $4 in, $20 out, $0.20 cache read, $5 cache write (5 minutes).
    const cost = estimateCost("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 200_000 });
    expect(cost).toBeCloseTo(4 + 2 + 0.4 + 1, 6);
    // OpenAI: cache writes cost the input price.
    expect(estimateCost("gpt-6.3-astra", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 })).toBeCloseTo(0.4 + 8, 6);
    expect(estimateCost("kimi-k3", { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBeNull();
  });

  it("follows dated price changes", () => {
    const before = Date.parse("2026-12-31T12:00:00Z");
    const after = Date.parse("2027-01-01T00:00:00Z");
    expect(priceOf("gemini-3.8-flash", before)?.input).toBe(0.75);
    expect(priceOf("gemini-3.8-flash", after)?.input).toBe(1.5);
  });
});

describe("token reports", () => {
  it("counts cache reads apart from the input, whatever the agent's convention", () => {
    // Claude: cache reads and writes already apart.
    expect(readTokens({ input_tokens: 12, output_tokens: 40, cache_read_input_tokens: 9000, cache_creation_input_tokens: 800 })).toEqual({
      inputTokens: 12,
      outputTokens: 40,
      cacheReadTokens: 9000,
      cacheWriteTokens: 800,
    });
    // OpenAI and Gemini: cached tokens are inside the input.
    expect(readTokens({ input_tokens: 10_000, cached_input_tokens: 7_000, output_tokens: 300 })).toEqual({ inputTokens: 3_000, outputTokens: 300, cacheReadTokens: 7_000 });
    expect(readTokens({ input_tokens: 500, cached: 200, output_tokens: 9 })).toEqual({ inputTokens: 300, outputTokens: 9, cacheReadTokens: 200 });
    // ACP.
    expect(readTokens({ inputTokens: 5, outputTokens: 6, cachedReadTokens: 7, cachedWriteTokens: 8 })).toEqual({ inputTokens: 5, outputTokens: 6, cacheReadTokens: 7, cacheWriteTokens: 8 });
    // Antigravity: reasoning apart from the output.
    expect(readTokens({ input_tokens: 14017, output_tokens: 306, thinking_tokens: 219, cache_read_tokens: 9303, total_tokens: 14323 })).toEqual({
      inputTokens: 14017,
      outputTokens: 525,
      cacheReadTokens: 9303,
    });
    expect(readTokens(null)).toEqual({});
    expect(readTokens({ input_tokens: -1, output_tokens: "x" })).toEqual({});
  });

  it("reads Claude Code's split per model", () => {
    const p = new ClaudeStreamParser();
    const events = p.push(
      j({
        type: "result",
        subtype: "success",
        total_cost_usd: 0.42,
        usage: { input_tokens: 30, output_tokens: 900, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 4_000 },
        modelUsage: {
          "claude-opus-5-5": { inputTokens: 20, outputTokens: 800, cacheReadInputTokens: 48_000, cacheCreationInputTokens: 4_000, costUSD: 0.4 },
          "claude-haiku-5-5": { inputTokens: 10, outputTokens: 100, cacheReadInputTokens: 2_000, cacheCreationInputTokens: 0, costUSD: 0.02 },
        },
      }),
    );
    expect(events[0]).toEqual({
      type: "usage",
      usage: {
        inputTokens: 30,
        outputTokens: 900,
        cacheReadTokens: 50_000,
        cacheWriteTokens: 4_000,
        costUsd: 0.42,
        durationMs: undefined,
        models: [
          { model: "claude-opus-5-5", inputTokens: 20, outputTokens: 800, cacheReadTokens: 48_000, cacheWriteTokens: 4_000, costUsd: 0.4 },
          { model: "claude-haiku-5-5", inputTokens: 10, outputTokens: 100, cacheReadTokens: 2_000, cacheWriteTokens: 0, costUsd: 0.02 },
        ],
      },
    });
    expect(readModelUsage({})).toBeUndefined();
    expect(readModelUsage([1])).toBeUndefined();
  });

  it("reads cached input from Codex and Gemini", () => {
    const codex = new CodexJsonParser().push(j({ type: "turn.completed", usage: { input_tokens: 1000, cached_input_tokens: 600, output_tokens: 50 } }));
    expect(codex[0]).toEqual({ type: "usage", usage: { inputTokens: 400, outputTokens: 50, cacheReadTokens: 600 } });
    const gemini = new GeminiStreamParser().push(j({ type: "result", status: "success", stats: { input_tokens: 800, cached: 500, output_tokens: 20, duration_ms: 10 } }));
    expect(gemini[0]).toEqual({ type: "usage", usage: { inputTokens: 300, outputTokens: 20, cacheReadTokens: 500, durationMs: 10 } });
  });

  it("bills every Codex request of a turn from the thread totals", () => {
    const m = new CodexItemMapper("/tmp", () => {});
    const report = (total: object, last: object) => m.notification("thread/tokenUsage/updated", { tokenUsage: { total, last } });
    // The thread had 5000 input tokens before this turn.
    report({ inputTokens: 6000, cachedInputTokens: 800, outputTokens: 120 }, { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 20 });
    report({ inputTokens: 7500, cachedInputTokens: 1700, outputTokens: 150 }, { inputTokens: 1500, cachedInputTokens: 900, outputTokens: 30 });
    expect(m.usage).toEqual({ inputTokens: 800, outputTokens: 50, cacheReadTokens: 1700 });
  });
});

describe("usage per model", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-usage-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("database v5 keeps the rows logged before it", () => {
    const path = join(dir, "v4.sqlite");
    const old = new Database(path);
    for (const sql of MIGRATIONS.slice(0, 4)) old.exec(sql);
    old.pragma("user_version = 4");
    old.exec("INSERT INTO usage_log (provider_id, model, input_tokens, output_tokens, cost_usd, created_at) VALUES ('codex', 'gpt-6.3-astra', 1000, 200, NULL, 5)");
    old.close();

    const { sqlite } = openDb(path);
    expect(sqlite.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    expect(sqlite.prepare("SELECT model, input_tokens, cache_read_tokens, cache_write_tokens, turn_id FROM usage_log").all()).toEqual([
      { model: "gpt-6.3-astra", input_tokens: 1000, cache_read_tokens: 0, cache_write_tokens: 0, turn_id: null },
    ]);
    sqlite.close();
  });

  it("sums tokens per exact model, prices them and keeps unknown models apart", () => {
    const { db, sqlite } = openDb(join(dir, "report.sqlite"));
    const store = new Store(db);
    const settings = new SettingsService(store);
    const usage = new UsageService(store, settings, { list: async () => [] } as unknown as ProviderRegistry, {});
    const now = Date.parse("2026-12-19T12:00:00Z");
    settings.recordResolution("claude-code", "opus", "claude-opus-5-5");

    // A Claude Code turn that used two models, with the costs it reported.
    store.logUsage(
      "claude-code",
      "opus",
      {
        inputTokens: 30,
        outputTokens: 900,
        costUsd: 0.42,
        models: [
          { model: "claude-opus-5-5", inputTokens: 20, outputTokens: 800, cacheReadTokens: 48_000, cacheWriteTokens: 4_000, costUsd: 0.4 },
          { model: "claude-haiku-5-5", inputTokens: 10, outputTokens: 100, cacheReadTokens: 2_000, cacheWriteTokens: 0, costUsd: 0.02 },
        ],
      },
      now - DAY,
      "turn-1",
    );
    // An older row logged under the alias, without a cost: priced from the list.
    store.logUsage("claude-code", "opus", { inputTokens: 1_000_000, outputTokens: 0 }, now - 3 * DAY, "turn-2");
    // Codex, priced from the list.
    store.logUsage("codex", "gpt-6.3-astra", { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 1_000_000 }, now - 2 * DAY, "turn-3");
    // An unknown model, a turn without a model, an old turn and the demo agent.
    store.logUsage("cursor", "kimi-k3", { inputTokens: 500, outputTokens: 50 }, now - DAY, "turn-4");
    store.logUsage("gemini", null, { inputTokens: 10, outputTokens: 1 }, now - DAY, "turn-5");
    store.logUsage("codex", "gpt-6.3-astra", { inputTokens: 1_000_000, outputTokens: 0 }, now - 20 * DAY, "turn-6");
    store.logUsage("mock", null, { inputTokens: 812, outputTokens: 164 }, now - DAY, "turn-7");

    const week = usage.models("7d", now);
    expect(week.turns).toBe(5);
    const byModel = Object.fromEntries(week.models.map((m) => [`${m.providerId}/${m.model}`, m]));
    expect(Object.keys(byModel).sort()).toEqual(["claude-code/claude-haiku-5-5", "claude-code/claude-opus-5-5", "codex/gpt-6.3-astra", "cursor/kimi-k3", "gemini/null"]);

    const opus = byModel["claude-code/claude-opus-5-5"]!;
    expect(opus).toMatchObject({ label: "Claude Opus 5.5", turns: 2, inputTokens: 1_000_020, outputTokens: 800, cacheReadTokens: 48_000, source: "both", complete: true });
    expect(opus.costUsd).toBeCloseTo(0.4 + 4, 6);
    expect(byModel["claude-code/claude-haiku-5-5"]).toMatchObject({ turns: 1, costUsd: 0.02, source: "agent" });
    expect(byModel["codex/gpt-6.3-astra"]!.costUsd).toBeCloseTo(8 + 4 + 0.4, 6);
    expect(byModel["codex/gpt-6.3-astra"]).toMatchObject({ label: "GPT 6.3 Astra", source: "prices", turns: 1 });
    expect(byModel["cursor/kimi-k3"]).toMatchObject({ costUsd: null, source: null, complete: false, label: "Kimi K3" });
    expect(byModel["gemini/null"]).toMatchObject({ model: null, costUsd: null, complete: false });
    expect(week.costUsd).toBeCloseTo(0.42 + 4 + 12.4, 6);
    // Most expensive first.
    expect(week.models.map((m) => m.model)).toEqual(["gpt-6.3-astra", "claude-opus-5-5", "claude-haiku-5-5", "kimi-k3", null]);

    const all = usage.models("all", now);
    expect(all.since).toBeNull();
    expect(all.turns).toBe(6);
    expect(all.models.find((m) => m.providerId === "codex")!.costUsd).toBeCloseTo(12.4 + 8, 6);

    // The provider card still counts a two-model turn once.
    expect(store.usageSince("claude-code", now - 7 * DAY).turns).toBe(2);
    expect(usage.models("30d", now + 400 * DAY)).toMatchObject({ turns: 0, costUsd: null, models: [] });
    sqlite.close();
  });
});
