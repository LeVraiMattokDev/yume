import { describe, expect, it } from "vitest";
import type { ProviderInfo, ProviderUsage, UsageReport } from "@yume/protocol";
import { amountText, leftOf, limitsShown, outdated, reportShown, tickText, tokensText } from "../src/lib/usage.ts";

describe("the usage screen", () => {
  it("writes tokens and dollars", () => {
    expect([950, 13_300, 5_000_000, 2_150_000_000].map(tokensText)).toEqual(["950", "13k", "5.0M", "2,150M"]);
    expect(amountText("cost", { tokens: 10, costUsd: 1.5 })).toBe("$1.50");
    expect(amountText("cost", { tokens: 10, costUsd: null })).toBeNull();
    expect(amountText("cost", { tokens: 0, costUsd: null })).toBe("$0.00");
    expect(amountText("tokens", { tokens: 10, costUsd: null })).toBe("10");
  });

  it("writes the graduations as short as they can be", () => {
    expect([0, 0.05].map((n) => tickText("cost", n, 0.05))).toEqual(["$0.00", "$0.05"]);
    expect([0, 20, 2000, 20_000].map((n) => tickText("cost", n, 20))).toEqual(["$0", "$20", "$2,000", "$20,000"]);
    expect([0, 5_000_000, 1_500_000, 2_000_000_000].map((n) => tickText("tokens", n, 5))).toEqual(["0", "5M", "1.5M", "2,000M"]);
  });

  it("leaves out the agents that are off or missing, and puts last those that tell nothing", () => {
    const usage = [
      { providerId: "gemini", status: "unsupported" },
      { providerId: "codex", status: "ok" },
      { providerId: "cursor", status: "missing" },
      { providerId: "claude-code", status: "pending" },
    ] as ProviderUsage[];
    const providers = [{ id: "claude-code", enabled: false }, { id: "codex", enabled: true }] as ProviderInfo[];
    expect(limitsShown(usage, providers).map((u) => u.providerId)).toEqual(["codex", "gemini"]);
  });

  it("warns when a check failed and the limits on show are older", () => {
    const quota = { groups: [{ name: null, windows: [] }], plan: null, checkedAt: 1 };
    expect(outdated({ quota, error: "agy usage failed" })).toBe("agy usage failed");
    expect(outdated({ quota })).toBeNull();
    // Nothing older on show: the card says that the check failed instead of the limits.
    expect(outdated({ quota: null, error: "agy usage failed" })).toBeNull();
  });

  describe("with the figures of 7 days, once 30 days are chosen", () => {
    const week = { period: "7d" } as UsageReport;
    const failure = { period: "30d", text: "Timed out" } as const;

    it("fades them while the others are on their way", () => {
      expect(reportShown("30d", week, null, true)).toEqual({ report: week, fading: true, error: null });
    });

    it("hides them when the others failed", () => {
      expect(reportShown("30d", week, failure, true)).toEqual({ report: null, fading: false, error: "Timed out" });
    });

    it("hides them when the computer is out of reach", () => {
      expect(reportShown("30d", week, null, false)).toEqual({ report: null, fading: false, error: null });
    });

    it("shows them again for 7 days, without the failure of the others", () => {
      expect(reportShown("7d", week, failure, false)).toEqual({ report: week, fading: false, error: null });
    });

    it("keeps them when only their refresh failed", () => {
      expect(reportShown("7d", week, { period: "7d", text: "Timed out" }, true)).toEqual({ report: week, fading: false, error: "Timed out" });
    });
  });

  it("says nothing of a window that ended", () => {
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: 2000 }, 1000)).toBe(75);
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: null }, 1000)).toBe(75);
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: 900 }, 1000)).toBeNull();
  });
});
