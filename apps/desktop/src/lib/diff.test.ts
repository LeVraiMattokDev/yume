import { describe, expect, it } from "vitest";
import { diffPath, hunkRange, markRanges, markWordChanges, parseUnifiedDiff, splitHighlightedLines, wordDiff } from "./diff.ts";

const DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1..2 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -10,4 +10,5 @@ function main() {
 const a = 1;
-const total = price * count;
+const total = price * quantity;
+const extra = 2;
 return a;
@@ -40 +41,0 @@
-gone();
`;

describe("parseUnifiedDiff", () => {
  it("numbers lines and keeps hunk ranges", () => {
    const lines = parseUnifiedDiff(DIFF);
    const hunks = lines.filter((l) => l.kind === "hunk");
    expect(hunks[0]!.hunk).toEqual({ oldStart: 10, oldLines: 4, newStart: 10, newLines: 5, context: "function main() {" });
    expect(hunks[1]!.hunk).toEqual({ oldStart: 40, oldLines: 1, newStart: 41, newLines: 0, context: "" });
    expect(lines.find((l) => l.kind === "add")).toMatchObject({ text: "const total = price * quantity;", new: 11 });
    expect(lines.find((l) => l.kind === "del")).toMatchObject({ text: "const total = price * count;", old: 11 });
  });

  it("gives each hunk the lines it covers", () => {
    const [first, second] = parseUnifiedDiff(DIFF).filter((l) => l.hunk);
    expect(hunkRange(first!.hunk!)).toEqual([10, 14]);
    // Pure deletion: the old side's line.
    expect(hunkRange(second!.hunk!)).toEqual([40, 40]);
  });

  it("reads the path from the headers", () => {
    expect(diffPath(DIFF)).toBe("src/app.ts");
    expect(diffPath("--- a/x.py\n+++ /dev/null\n")).toBe("x.py");
  });
});

describe("word diff", () => {
  it("marks only the changed word of a paired line", () => {
    const w = wordDiff("const total = price * count;", "const total = price * quantity;");
    expect(w).toEqual({ old: [[22, 27]], new: [[22, 30]] });
  });

  it("gives up when the lines share too little", () => {
    expect(wordDiff("alpha beta", "gamma delta")).toBeNull();
  });

  it("pairs deleted runs with the added lines that follow", () => {
    const lines = markWordChanges(parseUnifiedDiff(DIFF));
    expect(lines.find((l) => l.kind === "del" && l.old === 11)?.words).toEqual([[22, 27]]);
    expect(lines.find((l) => l.kind === "add" && l.new === 11)?.words).toEqual([[22, 30]]);
    // The extra added line has no counterpart.
    expect(lines.find((l) => l.kind === "add" && l.new === 12)?.words).toBeUndefined();
  });
});

describe("highlighted HTML", () => {
  it("closes and reopens spans across lines", () => {
    const html = '<span class="c">/* a\nb */</span> x';
    expect(splitHighlightedLines(html)).toEqual(['<span class="c">/* a</span>', '<span class="c">b */</span> x']);
  });

  it("marks text ranges around tags and entities", () => {
    const html = '<span class="k">a</span> &lt;b';
    expect(markRanges(html, [[0, 3]], "[", "]")).toBe('<span class="k">[a]</span>[ &lt;]b');
  });
});
