import { describe, expect, it } from "vitest";
import { appendReview, diffLines, fileLines, reviewLocation, reviewStep, selectedDiffLines, sourceLines } from "./review.ts";

describe("patch selections", () => {
  // Two highlighted spans. DOM ranges are ordered in both drag directions.
  const text = "old\nnew";
  const line = (start: number, end: number, dataset: object) => ({
    start, end, dataset, textContent: text.slice(start, end), childNodes: [{}],
    contains: (node: { at: number }) => node.at >= start && node.at <= end,
  });
  const rows = [line(0, 3, { old: "8" }), line(4, 7, { new: "15" })];
  function select(anchor: number, focus: number) {
    const from = Math.min(anchor, focus);
    const to = Math.max(anchor, focus);
    const range = {
      startContainer: { at: from }, endContainer: { at: to },
      intersectsNode: (el: typeof rows[number]) => from <= el.end && to >= el.start,
      cloneRange() {
        let a = from, b = to;
        return {
          setStart: (el: typeof rows[number]) => { a = el.start; },
          setEnd: (el: typeof rows[number]) => { b = el.end; },
          // Two points at the same text offset inside nested spans may not be collapsed.
          collapsed: false,
          toString: () => text.slice(a, b),
        };
      },
    };
    return selectedDiffLines(range as unknown as Range, rows as unknown as HTMLElement[]);
  }

  it.each([[0, 4], [4, 0]])("excludes the untouched addition when dragging from %i to %i", (from, to) => {
    expect(select(from, to)).toEqual({ start: 8, end: 8, before: true, excerpt: "old" });
  });

  it("counts a replacement once the selection contains an added character", () => {
    expect(select(0, 5)).toEqual({ start: 15, end: 15, before: false, excerpt: "new" });
    expect(select(3, 4)).toBeUndefined();
  });
});

describe("reviewing code from the keyboard", () => {
  it("extends in either direction and resets the anchor on a plain move", () => {
    const start = { head: 5, anchor: 5 };
    const up = reviewStep("ArrowUp", start, 10, true)!;
    expect(up).toEqual({ anchor: 5, head: 4 });
    expect(reviewStep("PageDown", up, 10, true)).toEqual({ anchor: 5, head: 9 });
    expect(reviewStep("PageUp", up, 10, false)).toEqual({ anchor: 0, head: 0 });
    expect(reviewStep("End", up, 10, false)).toEqual({ anchor: 9, head: 9 });
    expect(reviewStep("Home", start, 10, true)).toEqual({ anchor: 5, head: 0 });
    expect(reviewStep("ArrowDown", { head: 0, anchor: 0 }, 1, false)).toEqual({ anchor: 0, head: 0 });
    expect(reviewStep("Home", start, 0, true)).toBeUndefined();
    expect(reviewStep("Enter", start, 10, true)).toBeUndefined();
    expect(reviewStep("Tab", start, 10, false)).toBeUndefined();
  });

  it("keeps a blank line and orders an upwards selection", () => {
    const text = "one\n\nthree\nfour\n";
    expect(sourceLines(text, 4, 2)).toEqual({ start: 2, end: 4, before: false, excerpt: "\nthree\nfour" });
    expect(sourceLines(text, 2)).toEqual({ start: 2, end: 2, before: false, excerpt: "" });
  });
});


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
