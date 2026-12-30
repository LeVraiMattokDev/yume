import { describe, expect, it } from "vitest";
import { appendReview, diffLines, fileLines, reviewLocation } from "./review.ts";

describe("review locations", () => {
  it("uses whole lines and treats the end of a selection as exclusive", () => {
    const code = "one\ntwo\nthree\nlast";
    expect(fileLines(code, 1, 4)).toMatchObject({ start: 1, end: 1, excerpt: "one" });
    expect(fileLines(code, 4, 14)).toMatchObject({ start: 2, end: 3, excerpt: "two\nthree" });
    expect(fileLines(code, 14, code.length)).toMatchObject({ start: 4, end: 4, excerpt: "last" });
    expect(fileLines("\n\n", 0, 1)).toMatchObject({ start: 1, end: 1, excerpt: "" });
  });

  it("targets a renamed file before deletions and after replacements", () => {
    const old = { old: 8, text: "removed" };
    const added = { new: 15, text: "inserted" };
    const context = { old: 9, new: 16, text: "context" };
    const file = { path: "now.md", oldPath: "then.md" };
    const removed = diffLines([old, context]);
    expect(removed).toEqual({ start: 8, end: 9, before: true, excerpt: "removed\ncontext" });
    expect(reviewLocation({ ...file, lines: removed })).toBe("then.md:8-9");
    expect(reviewLocation({ ...file, lines: diffLines([old, added, context]) })).toBe("now.md:15-16");
    expect(diffLines([context])).toMatchObject({ before: false, start: 16 });
    expect(diffLines([])).toBeUndefined();
  });

  it("appends the note to the unmodified draft with its version, without embedding source text", () => {
    const location = { path: "src/hello there.ts", commit: "a1b2c3d4e5f67890", lines: diffLines([{ old: 3, text: "private" }]) };
    expect(appendReview("Existing  \n", location, "  restore this ", "Before")).toBe("Existing  \n\n`a1b2c3d4e5f6:src/hello there.ts:3` (Before) restore this");
    expect(appendReview("", { path: "a\n`.ts" }, "", "")).toBe("`\"a\\n\\u0060.ts\"` ");
  });
});
