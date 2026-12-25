import { describe, expect, it, vi } from "vitest";
import { formatClock, formatElapsed, formatPrice, formatShare, formatSlice, formatTokens, formatTokensTick, formatUsdTick, shortAge } from "./format.ts";

describe("formatTokens", () => {
  it("shortens, with the reader's decimal mark", () => {
    expect([950, 3_800, 128_400, 1_000_000].map((n) => formatTokens(n, "en"))).toEqual(["950", "3.8k", "128k", "1.0M"]);
    expect(formatTokens(3_800, "fr")).toBe("3,8k");
    expect(formatTokens(undefined)).toBeNull();
  });

  it("names billions in the reader's words", () => {
    expect(["en", "de"].map((l) => formatTokens(1_250_000_000, l as "en" | "de"))).toEqual(["1.3B", "1,3\u00a0Mrd."]);
  });
});

describe("usage figures", () => {
  it("writes shares and graduations with the digits they need", () => {
    expect([0, 0.004, 0.126, 1].map((n) => formatShare(n, "en"))).toEqual(["0%", "< 1%", "13%", "100%"]);
    expect([formatUsdTick(0.5, 0.5, "en"), formatUsdTick(15, 5, "en"), formatUsdTick(150_000, 50_000, "en")]).toEqual(["$0.50", "$15", "$150K"]);
    expect([0, 2_000, 1_500_000, 5_000_000, 10_000_000].map((n) => formatTokensTick(n, "fr"))).toEqual(["0", "2k", "1,5M", "5M", "10M"]);
  });

  it("names a slice by its unit", () => {
    const at = new Date(2025, 11, 1).getTime();
    expect(formatSlice(at, "day", "short", "en")).toBe("Dec 1");
    expect(formatSlice(at, "day", "full", "en")).toBe("Monday, December 1, 2025");
    expect(formatSlice(at, "week", "full", "en")).toBe("Week of December 1, 2025");
    expect(formatSlice(at, "month", "full", "en")).toBe("December 2025");
  });

  it("tells apart the two hours of the same name, when the clocks go back", () => {
    vi.stubEnv("TZ", "Europe/Paris");
    const [before, first, second, after] = [23, 24, 25, 26].map((h) => formatSlice(Date.UTC(2026, 9, 24, h), "hour", "full", "en"));
    expect([first, second]).toEqual(["Sunday, October 25 at 2:00 AM GMT+2", "Sunday, October 25 at 2:00 AM GMT+1"]);
    expect([before, after]).toEqual(["Sunday, October 25 at 1:00 AM", "Sunday, October 25 at 3:00 AM"]);
    vi.unstubAllEnvs();
  });

  it("keeps every decimal of a list price", () => {
    expect([8, 0.4, 0.075, 0.0125].map((n) => formatPrice(n, "en"))).toEqual(["$8.00", "$0.40", "$0.075", "$0.0125"]);
  });
});

describe("formatElapsed", () => {
  it("counts a night in hours", () => {
    expect([7_900, 185_000, 3_599_000, 3_600_000, 30_720_000].map(formatElapsed)).toEqual(["7 s", "3 min 5 s", "59 min 59 s", "1 h 0 min", "8 h 32 min"]);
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
