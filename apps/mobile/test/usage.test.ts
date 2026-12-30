import { describe, expect, it } from "vitest";
import type { ProviderInfo, ProviderUsage } from "@yume/protocol";
import { amountText, leftOf, limitsShown, tickText, tokensText } from "../src/lib/usage.ts";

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

  it("says nothing of a window that ended", () => {
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: 2000 }, 1000)).toBe(75);
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: null }, 1000)).toBe(75);
    expect(leftOf({ kind: "5h", usedFraction: 0.25, resetsAt: 900 }, 1000)).toBeNull();
  });
});
