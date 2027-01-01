import { describe, expect, it } from "vitest";
import type { LocalUsage, ModelUsage, ProviderUsage, UsageReport } from "@yume/protocol";
import { en } from "../i18n/en.ts";
import { axisTicks, labelledSlices, limitsOrder, localText, noLimitsText, quotaPace, summarize, totalTokens } from "./usage.ts";

const HOUR = 3_600_000;

describe("quota pace", () => {
  const now = 1_797_883_000_000;

  it("compares what is left with the time left", () => {
    // Half of the 5 hours to come: 80% left is 30 points under pace, 20% left is 30 over.
    const at = (usedFraction: number) => quotaPace({ kind: "5h", usedFraction, resetsAt: now + 2.5 * HOUR }, now);
    expect(at(0.2)).toEqual({ expected: 0.5, margin: 30 });
    expect(at(0.8)).toEqual({ expected: 0.5, margin: -30 });
    expect(at(0.5)?.margin).toBe(0);
  });

  it("uses the length the provider gives, and never goes past a full window", () => {
    expect(quotaPace({ kind: "other", usedFraction: 0, resetsAt: now + 3 * HOUR, durationMs: 12 * HOUR }, now)?.expected).toBe(0.25);
    expect(quotaPace({ kind: "5h", usedFraction: 0, resetsAt: now + 6 * HOUR }, now)?.expected).toBe(1);
  });

  it("says nothing without a reset to come or a known length", () => {
    expect(quotaPace({ kind: "week", usedFraction: 0.1, resetsAt: null }, now)).toBeNull();
    expect(quotaPace({ kind: "week", usedFraction: 0.1, resetsAt: now - 1 }, now)).toBeNull();
    expect(quotaPace({ kind: "other", usedFraction: 0.1, resetsAt: now + HOUR }, now)).toBeNull();
  });
});

describe("token totals", () => {
  it("counts cache reads and writes with input and output", () => {
    // 100 uncached input, 900 read from the cache, 20 output: 1020, everywhere.
    expect(totalTokens({ inputTokens: 100, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 20 })).toBe(1020);
    expect(totalTokens({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 })).toBe(10);
  });

  it("reads a daemon that sends no cache counts", () => {
    expect(totalTokens({ inputTokens: 100, outputTokens: 20 })).toBe(120);
  });
});

describe("limits cards", () => {
  const card = (providerId: string, status: ProviderUsage["status"]) => ({ providerId, status }) as ProviderUsage;

  it("keeps the same order whatever the daemon sends, agents without limits last", () => {
    const cards = [card("cursor", "unsupported"), card("mistral-vibe", "ok"), card("gemini", "unsupported"), card("new-agent", "ok"), card("codex", "error"), card("claude-code", "pending")];
    const wanted = ["claude-code", "codex", "mistral-vibe", "new-agent", "gemini", "cursor"];
    expect(limitsOrder(cards).map((u) => u.providerId)).toEqual(wanted);
    expect(limitsOrder(cards.toReversed()).map((u) => u.providerId)).toEqual(wanted);
  });

  it("tells the tokens that were counted from the requests without a count", () => {
    const text = (turns: number, inputTokens: number, unmeasured?: number) =>
      localText(en.usage, { turns, inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null, unmeasured } as LocalUsage, String, String);
    expect(text(0, 0, 0)).toBe("Nothing yet");
    expect(text(4, 290, 0)).toBe("4 requests, 290 tokens");
    expect(text(4, 290, 3)).toBe("4 requests, 290 tokens (3 without a token count)");
    expect(text(3, 0, 3)).toBe("3 requests, token count unknown");
    // A daemon that does not tell.
    expect(text(1, 290)).toBe("1 request, 290 tokens");
  });

  it("does not say that Cursor has no limits", () => {
    expect(noLimitsText(en.usage, "cursor")).toContain("/usage");
    expect(noLimitsText(en.usage, "gemini")).toBe(en.usage.unavailable);
  });
});

describe("figures of a report", () => {
  const model = (providerId: string, name: string, more: Partial<ModelUsage>): ModelUsage => ({
    providerId,
    model: name,
    label: name,
    turns: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: null,
    source: null,
    complete: true,
    price: null,
    savedUsd: null,
    points: [],
    ...more,
  });
  const report: UsageReport = {
    period: "7d",
    unit: "day",
    starts: [0, 1, 2],
    agents: [
      { providerId: "codex", turns: 3 },
      { providerId: "cursor", turns: 1 },
      { providerId: "claude-code", turns: 2 },
    ],
    models: [
      model("claude-code", "opus", { inputTokens: 30, costUsd: 3, source: "agent", savedUsd: 5, points: [{ slice: 0, tokens: 10, costUsd: 1 }, { slice: 2, tokens: 20, costUsd: 2 }] }),
      model("claude-code", "haiku", { cacheReadTokens: 5, costUsd: 0.5, source: "agent", savedUsd: 1, points: [{ slice: 2, tokens: 5, costUsd: 0.5 }] }),
      model("codex", "sol", { outputTokens: 7, costUsd: 4, source: "prices", savedUsd: 0, points: [{ slice: 1, tokens: 7, costUsd: 4 }] }),
      model("cursor", "kimi", { inputTokens: 9, complete: false, points: [{ slice: 1, tokens: 9, costUsd: null }] }),
    ],
    pricesAsOf: "2026-12-19",
  };

  it("adds up the agents, each with every slice, in a fixed order", () => {
    const all = summarize(report, []);
    expect(all).toMatchObject({ turns: 6, tokens: 51, costUsd: 7.5, inputTokens: 39, outputTokens: 7, cacheReadTokens: 5, savedUsd: 6, source: "both" });
    expect(all.agents.map((a) => a.id)).toEqual(["claude-code", "codex", "cursor"]);
    expect(all.agents[0]).toMatchObject({ turns: 2, tokens: 35, costUsd: 3.5 });
    expect(all.agents[0]!.slices).toEqual([{ tokens: 10, costUsd: 1 }, { tokens: 0, costUsd: null }, { tokens: 25, costUsd: 2.5 }]);
    expect(all.unpriced.map((m) => m.model)).toEqual(["kimi"]);
  });

  it("leaves hidden agents out of every figure", () => {
    expect(summarize(report, ["codex", "cursor"])).toMatchObject({ turns: 2, tokens: 35, costUsd: 3.5, source: "agent", unpriced: [] });
    // Nothing priced is not the same as free.
    expect(summarize(report, ["codex", "claude-code"])).toMatchObject({ tokens: 9, costUsd: null, savedUsd: null, source: null });
  });
});

describe("chart axes", () => {
  it("graduates in round steps, just above the highest column", () => {
    expect(axisTicks(17.4, 0.01)).toEqual([0, 5, 10, 15, 20]);
    expect(axisTicks(20, 0.01)).toEqual([0, 5, 10, 15, 20]);
    expect(axisTicks(1_250_000, 1)).toEqual([0, 500_000, 1_000_000, 1_500_000]);
    expect(axisTicks(3, 1)).toEqual([0, 1, 2, 3]);
    expect(axisTicks(0, 0.01)).toEqual([0, 0.01]);
  });

  it("labels a few slices, the latest always", () => {
    expect(labelledSlices(7, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(labelledSlices(24, 8)).toEqual([2, 5, 8, 11, 14, 17, 20, 23]);
    expect(labelledSlices(90, 8)).toHaveLength(8);
    expect(labelledSlices(90, 8).at(-1)).toBe(89);
  });
});
