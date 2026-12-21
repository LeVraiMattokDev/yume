import { describe, expect, it } from "vitest";
import { quotaPace, totalTokens } from "./usage.ts";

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
    // 100 uncached input, 900 read from the cache, 20 output: 1020, in both views.
    expect(totalTokens({ inputTokens: 100, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 20 })).toBe(1020);
    expect(totalTokens({ inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 })).toBe(10);
  });

  it("reads a daemon that sends no cache counts", () => {
    expect(totalTokens({ inputTokens: 100, outputTokens: 20 })).toBe(120);
  });
});
