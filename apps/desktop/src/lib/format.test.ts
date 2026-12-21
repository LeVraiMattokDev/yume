import { describe, expect, it } from "vitest";
import { formatClock, formatDuration, formatTokens, shortAge } from "./format.ts";

describe("formatTokens", () => {
  it("shortens, with the reader's decimal mark", () => {
    expect([950, 3_800, 128_400, 1_000_000].map((n) => formatTokens(n, "en"))).toEqual(["950", "3.8k", "128k", "1.0M"]);
    expect(formatTokens(3_800, "fr")).toBe("3,8k");
    expect(formatTokens(undefined)).toBeNull();
  });
});

describe("formatDuration", () => {
  it("never says 60 seconds, and uses the reader's decimal mark", () => {
    expect([950, 2_400, 59_970, 119_600, 125_000].map((ms) => formatDuration(ms, "en"))).toEqual(["950 ms", "2.4 s", "1 min 0 s", "2 min 0 s", "2 min 5 s"]);
    expect(formatDuration(2_400, "fr")).toBe("2,4 s");
  });
});

describe("formatClock", () => {
  it("reads like a stopwatch", () => {
    expect([0, 7_900, 760_000, 3_909_000].map(formatClock)).toEqual(["0:00", "0:07", "12:40", "1:05:09"]);
  });
});

describe("shortAge", () => {
  it("drops the ago", () => {
    const now = Date.UTC(2026, 0, 10);
    expect([60, 5 * 60, 3 * 3600, 2 * 86_400].map((s) => shortAge(now - s * 1000, now))).toEqual(["1m", "5m", "3h", "2d"]);
  });
});
