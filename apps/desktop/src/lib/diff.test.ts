import { describe, expect, it } from "vitest";
import { diffPath, diffStats, hunkRange, indentOf, markRanges, markWordChanges, parseUnifiedDiff, splitFiles, splitHighlightedLines, stepHunk, wordDiff } from "./diff.ts";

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

  it("aligns what wraps with the code of its line", () => {
    expect(indentOf("return a;")).toBe(0);
    expect(indentOf("    return a;")).toBe(4);
    expect(indentOf("  \treturn a;")).toBe(4);
    expect(indentOf(" ".repeat(40))).toBe(12);
  });

  it("tells once where a renamed file comes from", () => {
    const moved = "diff --git a/lib/a b.ts b/src/c.ts\nsimilarity index 100%\nrename from lib/a b.ts\nrename to src/c.ts\n";
    expect(parseUnifiedDiff(moved)).toEqual([{ kind: "meta", text: "", from: "lib/a b.ts" }]);
  });
});

describe("stepHunk", () => {
  const at = (scrollTop: number) => ({ scrollTop, clientHeight: 100, scrollHeight: 400 });

  it("goes from one hunk to the next, then to another file", () => {
    expect(stepHunk([0, 150, 380], at(0), 1)).toBe(150);
    expect(stepHunk([0, 150, 380], at(150), 1)).toBe(380);
    // The last hunk is too close to the end to reach the top.
    expect(stepHunk([0, 150, 380], at(300), 1)).toBeNull();
    expect(stepHunk([20], at(0), 1)).toBeNull();
  });

  it("goes back to the top of the hunk on screen first", () => {
    expect(stepHunk([20, 150], at(200), -1)).toBe(150);
    expect(stepHunk([20, 150], at(20), -1)).toBe(0);
    expect(stepHunk([20, 150], at(0), -1)).toBeNull();
  });
});

describe("several files in one diff", () => {
  const removed = "--- a/README.md\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-# Toy\n--- a list\n";
  const edited = "--- a/src/words.js\n+++ b/src/words.js\n@@ -4,1 +4,2 @@\n }\n+// more\n";

  it("gives each file its own", () => {
    expect(splitFiles(removed + edited).map(diffPath)).toEqual(["README.md", "src/words.js"]);
    expect(splitFiles(edited)).toEqual([edited]);
  });

  it("does not take the header of a file for lines of the one before", () => {
    expect(diffStats(removed + edited)).toEqual({ additions: 1, deletions: 2 });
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

  it("marks blank only when nothing else changed", () => {
    expect(wordDiff("  run(a);", "    run(b);")).toEqual({ old: [[6, 7]], new: [[8, 9]] });
    expect(wordDiff("  run(a);", "    run(a);")).toEqual({ old: [[0, 2]], new: [[0, 4]] });
    expect(wordDiff("run(a);", "run(a);  ")).toEqual({ old: [], new: [[7, 9]] });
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
