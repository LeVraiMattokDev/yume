import { describe, expect, it } from "vitest";
import { formatTokens, shortAge } from "./format.ts";

describe("formatTokens", () => {
  it("shortens, with the reader's decimal mark", () => {
    expect([950, 3_800, 128_400, 1_000_000].map((n) => formatTokens(n, "en"))).toEqual(["950", "3.8k", "128k", "1.0M"]);
    expect(formatTokens(3_800, "fr")).toBe("3,8k");
    expect(formatTokens(undefined)).toBeNull();
  });
});

describe("shortAge", () => {
  it("drops the ago", () => {
    const now = Date.UTC(2026, 0, 10);
    expect([60, 5 * 60, 3 * 3600, 2 * 86_400].map((s) => shortAge(now - s * 1000, now))).toEqual(["1m", "5m", "3h", "2d"]);
  });
});
