import { describe, expect, it } from "vitest";
import { firstInView, matchCode } from "./find-code.ts";

const block = (...values: string[]) => values.map((data) => ({ data }));

describe("find in code", () => {
  it("finds a phrase split across multiple tokens and preserves UTF-16 offsets", () => {
    const line = block("/* 🌙 */ ex", "port", "", " ", "const", " night");
    const result = matchCode([line], "EXPORT const");
    expect(result.count).toBe(1);
    expect(result.at(0)).toEqual({ from: { node: line[0], offset: 9 }, to: { node: line[4], offset: 5 } });
    expect(result.at(1)).toBeNull();
  });

  it("uses the correct token on both sides of adjacent matches", () => {
    const parts = block("[", "a", "]", "[a]", "!");
    const result = matchCode([parts], "[a]");
    expect(result.count).toBe(2);
    expect(result.at(0)?.from.node).toBe(parts[0]);
    expect(result.at(0)?.to).toEqual({ node: parts[2], offset: 1 });
    expect(result.at(1)).toEqual({ from: { node: parts[3], offset: 0 }, to: { node: parts[3], offset: 3 } });
  });

  it("does not join two patch lines, include empty tokens or treat punctuation as a pattern", () => {
    const rows = [block("a."), block(), block("", "ba.b"), block("aXb")];
    expect(matchCode(rows, "").count).toBe(0);
    const result = matchCode(rows, "a.b");
    expect(result.count).toBe(1);
    expect(result.at(0)).toEqual({ from: { node: rows[2]![1], offset: 1 }, to: { node: rows[2]![1], offset: 4 } });
  });

  it("can go straight to the last of many hits", () => {
    const result = matchCode([block("a".repeat(220_000))], "a");
    expect(result.count).toBe(220_000);
    expect(result.at(result.count - 1)?.to.offset).toBe(220_000);
    let probes = 0;
    expect(firstInView(result.count, (index) => { probes++; return index < 216_413; })).toBe(216_413);
    expect(probes).toBeLessThan(20);
    expect(firstInView(6, () => false)).toBe(0);
    expect(firstInView(6, () => true)).toBe(5);
    expect(firstInView(0, () => false)).toBe(-1);
  });
});
