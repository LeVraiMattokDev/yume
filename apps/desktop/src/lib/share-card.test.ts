import type { ModelUsage, UsageReport } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en.ts";
import {
  agentHex,
  buildBakusCardModel,
  buildCompareCardModel,
  buildUsageCardModel,
  fastestContenderId,
  shareFilename,
  THEME_PALETTES,
  type CompareShareContender,
} from "./share-card.ts";

const testT = en;

function makeContender(overrides: Partial<CompareShareContender> = {}): CompareShareContender {
  return {
    id: "c1",
    place: 0,
    providerId: "claude-code",
    name: "Claude Code",
    modelLine: "Sonnet 4.5",
    state: "done",
    kept: false,
    files: 3,
    additions: 42,
    deletions: 12,
    elapsedMs: 12_000,
    outputTokens: 1500,
    costUsd: 0.25,
    ...overrides,
  };
}

function makeModel(providerId: string, model: string, more: Partial<ModelUsage>): ModelUsage {
  return {
    providerId,
    model,
    label: model,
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
  };
}

describe("fastestContenderId", () => {
  it("picks the strictly fastest done contender when at least two done contenders have positive timing", () => {
    const contenders = [
      makeContender({ id: "slow", elapsedMs: 45_000 }),
      makeContender({ id: "fast", elapsedMs: 18_000 }),
      makeContender({ id: "mid", elapsedMs: 25_000 }),
    ];
    expect(fastestContenderId(contenders)).toBe("fast");
  });

  it("ignores working, failed, stopped, and zero-ms contenders", () => {
    const contenders = [
      makeContender({ id: "working", state: "working", elapsedMs: 1_000 }),
      makeContender({ id: "failed", state: "failed", elapsedMs: 2_000 }),
      makeContender({ id: "zero", state: "done", elapsedMs: 0 }),
      makeContender({ id: "done-a", state: "done", elapsedMs: 20_000 }),
      makeContender({ id: "done-b", state: "done", elapsedMs: 15_000 }),
    ];
    expect(fastestContenderId(contenders)).toBe("done-b");
  });

  it("returns null on a tie or when fewer than two done contenders have positive timing", () => {
    expect(
      fastestContenderId([
        makeContender({ id: "a", elapsedMs: 10_000 }),
        makeContender({ id: "b", elapsedMs: 10_000 }),
      ]),
    ).toBeNull();

    expect(fastestContenderId([makeContender({ id: "only", elapsedMs: 10_000 })])).toBeNull();

    expect(
      fastestContenderId([
        makeContender({ id: "zero", state: "done", elapsedMs: 0 }),
        makeContender({ id: "timed", state: "done", elapsedMs: 8_000 }),
      ]),
    ).toBeNull();
  });
});

describe("buildCompareCardModel", () => {
  it("applies hideBranch and hideCost privacy options, caps at 4 contenders, and marks kept and fastest", () => {
    const input = {
      kind: "compare" as const,
      title: "Refactor parser",
      baseRef: "feat/parser-v2",
      contenders: [
        makeContender({ id: "a", place: 0, elapsedMs: 30_000, kept: true, costUsd: 0.42 }),
        makeContender({ id: "b", place: 1, elapsedMs: 14_000, costUsd: 0.18 }),
        makeContender({ id: "c", place: 2, elapsedMs: 22_000, costUsd: 0.21 }),
        makeContender({ id: "d", place: 3, elapsedMs: 28_000, costUsd: 0.35 }),
        makeContender({ id: "overflow", place: 4, elapsedMs: 5_000, costUsd: 0.05 }),
      ],
    };

    const full = buildCompareCardModel(input, {}, testT);
    expect(full.branch).toBe("feat/parser-v2");
    expect(full.contenders).toHaveLength(4);
    expect(full.fastestId).toBe("b");
    expect(full.contenders[0]?.kept).toBe(true);
    expect(full.contenders[0]?.statusLabel).toBe("Kept");
    expect(full.contenders[0]?.costText).toBe("$0.42");
    expect(full.contenders[1]?.isFastest).toBe(true);

    const hidden = buildCompareCardModel(input, { hideBranch: true, hideCost: true }, testT);
    expect(hidden.branch).toBeNull();
    expect(hidden.contenders.every((c) => c.costText === null)).toBe(true);
  });
});

describe("buildUsageCardModel", () => {
  const report: UsageReport = {
    period: "7d",
    unit: "day",
    starts: [
      Date.UTC(2026, 11, 1),
      Date.UTC(2026, 11, 2),
      Date.UTC(2026, 11, 3),
    ],
    agents: [
      { providerId: "codex", turns: 4 },
      { providerId: "claude-code", turns: 2 },
    ],
    models: [
      makeModel("claude-code", "sonnet", {
        inputTokens: 1_000,
        outputTokens: 500,
        cacheReadTokens: 2_000,
        cacheWriteTokens: 500,
        costUsd: 1.5,
        source: "agent",
        savedUsd: 0.45,
        points: [
          { slice: 0, tokens: 1_500, costUsd: 0.5 },
          { slice: 2, tokens: 2_500, costUsd: 1.0 },
        ],
      }),
      makeModel("codex", "gpt-5", {
        inputTokens: 4_000,
        outputTokens: 1_000,
        cacheReadTokens: 500,
        costUsd: 3.0,
        source: "prices",
        savedUsd: 0.1,
        points: [
          { slice: 0, tokens: 2_500, costUsd: 1.5 },
          { slice: 1, tokens: 3_000, costUsd: 1.5 },
        ],
      }),
    ],
    pricesAsOf: "2026-12-19",
  };

  it("switches between cost and tokens, sorts agents, normalizes stacked slices, and gates cache savings", () => {
    const costModel = buildUsageCardModel(
      {
        kind: "usage",
        report,
        hidden: [],
        initialMetric: "cost",
        agentNames: { "claude-code": "Claude Code", codex: "Codex" },
      },
      {},
      testT,
    );
    expect(costModel.metric).toBe("cost");
    expect(costModel.heroText).toBe("$4.50");
    expect(costModel.savedText).toBe("$0.55 saved from cache");
    expect(costModel.agents.map((a) => a.id)).toEqual(["codex", "claude-code"]);
    expect(costModel.slices[0]?.total).toBeCloseTo(2.0, 6);
    const slice0RatioSum = costModel.slices[0]!.segments.reduce((s, seg) => s + seg.ratio, 0);
    expect(slice0RatioSum).toBeCloseTo(1, 6);
    expect(costModel.totals).toHaveLength(4);
    // Fresh tokens must include both inputTokens and cacheWriteTokens (matches Overview.tsx).
    expect(costModel.totals[2]?.value).toBe("5.5k");

    const tokenModel = buildUsageCardModel(
      {
        kind: "usage",
        report,
        hidden: [],
        initialMetric: "cost",
        agentNames: { "claude-code": "Claude Code", codex: "Codex" },
      },
      { metric: "tokens" },
      testT,
    );
    expect(tokenModel.metric).toBe("tokens");
    expect(tokenModel.heroText).toBe("9.5k");
    expect(tokenModel.savedText).toBeNull();
    expect(tokenModel.slices[1]?.total).toBe(3_000);
    expect(tokenModel.slices[0]?.total).toBe(4_000);
    expect(tokenModel.slices[0]!.segments.reduce((s, seg) => s + seg.ratio, 0)).toBeCloseTo(1, 6);
  });

  it("hides cache savings when savedUsd is below one cent", () => {
    const tinyReport: UsageReport = {
      ...report,
      models: [
        makeModel("codex", "mini", {
          inputTokens: 100,
          costUsd: 0.02,
          source: "prices",
          savedUsd: 0.005,
          points: [{ slice: 0, tokens: 100, costUsd: 0.02 }],
        }),
      ],
    };
    const model = buildUsageCardModel(
      { kind: "usage", report: tinyReport, hidden: [], initialMetric: "cost", agentNames: {} },
      {},
      testT,
    );
    expect(model.savedText).toBeNull();
  });
});

describe("buildBakusCardModel", () => {
  const squad = Array.from({ length: 8 }, (_, i) => ({
    id: `b${i}`,
    name: `Baku ${i + 1}`,
    look: { coat: "indigo" as const, mark: "moon" as const },
    mood: "awake" as const,
    status: "Ready",
    job: `Watch listing #${i + 1}`,
    agentLabel: "Claude Code",
    active: i % 2 === 0,
  }));

  it("caps squad cards at 6, tracks overflow and active count, and masks job when hideDetails is true", () => {
    const full = buildBakusCardModel({ kind: "bakus", mode: "squad", bakus: squad }, {}, testT);
    expect(full.mode).toBe("squad");
    if (full.mode !== "squad") throw new Error("Expected squad mode");
    expect(full.bakus).toHaveLength(6);
    expect(full.overflowCount).toBe(2);
    expect(full.activeCount).toBe(4);
    expect(full.bakus[0]?.job).toBe("Watch listing #1");

    const hidden = buildBakusCardModel({ kind: "bakus", mode: "squad", bakus: squad }, { hideDetails: true }, testT);
    if (hidden.mode !== "squad") throw new Error("Expected squad mode");
    expect(hidden.bakus.every((b) => b.job === "")).toBe(true);
  });

  it("supports single mode and masks job when hideDetails is true", () => {
    const input = {
      kind: "bakus" as const,
      mode: "single" as const,
      baku: {
        id: "momo",
        name: "Momo",
        look: { coat: "amber" as const, mark: "star" as const },
        mood: "busy" as const,
        status: "At work",
        job: "Compare mechanical keyboards",
        agentLabel: "Codex",
        nextRunLabel: "Tomorrow 8:00",
      },
    };
    const visible = buildBakusCardModel(input, {}, testT);
    if (visible.mode !== "single") throw new Error("Expected single mode");
    expect(visible.baku.job).toBe("Compare mechanical keyboards");

    const hidden = buildBakusCardModel(input, { hideDetails: true }, testT);
    if (hidden.mode !== "single") throw new Error("Expected single mode");
    expect(hidden.baku.job).toBe("");
  });
});

describe("shareFilename and palettes", () => {
  it("sanitizes accents, punctuation, spaces, and empty titles", () => {
    expect(
      shareFilename({
        kind: "compare",
        title: "Café & Crème: UI v2!",
        baseRef: "main",
        contenders: [],
      }),
    ).toBe("yume-compare-cafe-creme-ui-v2.png");

    expect(
      shareFilename({
        kind: "compare",
        title: "   !!!   ",
        baseRef: "main",
        contenders: [],
      }),
    ).toBe("yume-compare.png");

    expect(
      shareFilename({
        kind: "usage",
        report: { period: "30d", unit: "day", starts: [], agents: [], models: [], pricesAsOf: "2026-12-19" },
        hidden: [],
        initialMetric: "cost",
        agentNames: {},
      }),
    ).toBe("yume-usage-30d.png");

    expect(shareFilename({ kind: "bakus", mode: "squad", bakus: [] })).toBe("yume-bakus.png");

    expect(
      shareFilename({
        kind: "bakus",
        mode: "single",
        baku: {
          id: "1",
          name: "Yūzu!",
          look: { coat: "sky", mark: "wave" },
          mood: "awake",
          status: "Ready",
          job: "",
          agentLabel: "",
          nextRunLabel: null,
        },
      }),
    ).toBe("yume-baku-yuzu.png");
  });

  it("exposes all five theme palettes and agent hex helpers", () => {
    expect(Object.keys(THEME_PALETTES).sort()).toEqual(["day", "dusk", "mist", "sunrise", "sunset"]);
    expect(THEME_PALETTES.dusk.dark).toBe(true);
    expect(THEME_PALETTES.day.dark).toBe(false);
    expect(agentHex("claude-code", false)).toBe("#c04a20");
    expect(agentHex("claude-code", true)).toBe("#d45730");
    expect(agentHex("unknown-agent", false)).toBe("#5c6989");
  });
});
