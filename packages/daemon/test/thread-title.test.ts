import { describe, expect, it } from "vitest";
import { titleFrom } from "@yume/protocol";

describe("title of a thread", () => {
  it("takes the first line, cut at 60 characters without breaking an emoji", () => {
    expect(titleFrom("  Fix the login\nand the rest")).toBe("Fix the login");
    expect(titleFrom("a".repeat(70))).toBe("a".repeat(59) + "…");
    expect(titleFrom("a".repeat(58) + "🌙".repeat(5))).toBe("a".repeat(58) + "…");
    expect(titleFrom(" \n ")).toBeNull();
  });
});
