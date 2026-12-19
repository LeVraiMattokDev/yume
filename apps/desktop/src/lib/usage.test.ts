import { describe, expect, it } from "vitest";
import { totalTokens } from "./usage.ts";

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
