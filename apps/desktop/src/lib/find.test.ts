import { describe, expect, it } from "vitest";
import { matchOffsets, mayHold, stepMatch } from "./find.ts";

describe("find in thread", () => {
  it("finds every occurrence, ignoring case, without overlaps", () => {
    expect(matchOffsets("Yume yume YUME", "yume")).toEqual([0, 5, 10]);
    expect(matchOffsets("aaaa", "aa")).toEqual([0, 2]);
    expect(matchOffsets("text", "")).toEqual([]);
    expect(matchOffsets("text", "zz")).toEqual([]);
  });

  it("keeps the place of a match after letters whose lowercase is longer", () => {
    expect(matchOffsets("İİ zebra", "zebra")).toEqual([3]);
  });

  it("takes the query as it is written", () => {
    expect(matchOffsets("a.b axb C:\\dir (x)", ".")).toEqual([1]);
    expect(matchOffsets("a.b axb C:\\dir (x)", "c:\\DIR (")).toEqual([8]);
  });

  it("expects a query in Markdown whatever the marks between its words", () => {
    expect(mayHold("Run the **full** suite", "The full suite")).toBe(true);
    expect(mayHold("Read [the docs](https://yume.dev) first", "docs first")).toBe(true);
    expect(mayHold("Run the suite", "the full suite")).toBe(false);
    expect(mayHold("Run the suite", "")).toBe(false);
  });

  it("steps through matches and wraps around", () => {
    expect(stepMatch(-1, 3, 1)).toBe(0);
    expect(stepMatch(-1, 3, -1)).toBe(2);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});
