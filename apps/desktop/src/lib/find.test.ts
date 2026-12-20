import { describe, expect, it } from "vitest";
import { matchOffsets, stepMatch } from "./find.ts";

describe("find in thread", () => {
  it("finds every occurrence, ignoring case, without overlaps", () => {
    expect(matchOffsets("Yume yume YUME", "yume")).toEqual([0, 5, 10]);
    expect(matchOffsets("aaaa", "aa")).toEqual([0, 2]);
    expect(matchOffsets("text", "")).toEqual([]);
    expect(matchOffsets("text", "zz")).toEqual([]);
  });

  it("steps through matches and wraps around", () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});
