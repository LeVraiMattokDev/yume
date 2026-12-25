import type { FileEntry, GitFileChange } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { changesIn, flatten, type Folder, MAX_DEPTH, treeStep } from "./file-tree.ts";

const dir = (path: string): FileEntry => ({ name: path.split("/").pop()!, path, kind: "dir" });
const file = (path: string): FileEntry => ({ name: path.split("/").pop()!, path, kind: "file", size: 1 });
const listed = (...entries: FileEntry[]): Folder => ({ entries, truncated: false });

describe("file tree rows", () => {
  it("draws open folders under their parent", () => {
    const folders = new Map<string, Folder>([
      ["", listed(dir("src"), file("README.md"))],
      ["src", listed(file("src/main.ts"))],
    ]);
    const rows = flatten(folders, new Set(["", "src"]));
    expect(rows.map((r) => (r.kind === "entry" ? `${r.depth}:${r.entry.path}` : `${r.depth}:${r.text}`))).toEqual(["0:src", "1:src/main.ts", "0:README.md"]);
  });

  it("stops at a folder already on the way, as an older daemon reported a link to a parent", () => {
    // That daemon answered the real path of the folder: "a/loop" listed "a" again, whose entry is "a/loop".
    const folders = new Map<string, Folder>([
      ["", listed(dir("a"))],
      ["a", listed(dir("a/loop"))],
      ["a/loop", listed(dir("a/loop"))],
    ]);
    const rows = flatten(folders, new Set(["", "a", "a/loop"]));
    expect(rows.map((r) => (r.kind === "entry" ? `${r.depth}:${r.entry.path}` : r.text))).toEqual(["0:a", "1:a/loop", "2:a/loop"]);
  });

  it("never goes deeper than the limit, whatever the daemon answers", () => {
    // Every listing names one more level: a loop nobody marked.
    const folders = new Map<string, Folder>();
    const open = new Set<string>([""]);
    let path = "";
    for (let i = 0; i < MAX_DEPTH + 20; i++) {
      const next = path ? `${path}/x` : "x";
      folders.set(path, listed(dir(next)));
      open.add(next);
      path = next;
    }
    const rows = flatten(folders, open);
    expect(rows.length).toBeLessThanOrEqual(MAX_DEPTH + 2);
    expect(rows.at(-1)).toMatchObject({ kind: "note", text: "deep", depth: MAX_DEPTH + 1 });
  });

  it("does not expand loops, pipes or links out", () => {
    const folders = new Map<string, Folder>([
      [
        "",
        listed({ name: "up", path: "up", kind: "loop" }, { name: "pipe", path: "pipe", kind: "special" }, { name: "out", path: "out", kind: "outside" }),
      ],
      ["up", listed(dir("up/up"))],
    ]);
    expect(flatten(folders, new Set(["", "up"])).map((r) => r.kind === "entry" && r.entry.path)).toEqual(["up", "pipe", "out"]);
  });
});

describe("changes in the tree", () => {
  const change = (path: string, status: GitFileChange["status"]): GitFileChange => ({ path, status, staged: false, additions: 1, deletions: 0 });

  it("marks the files, and the folders that lead to them", () => {
    const { changed, leading } = changesIn([change("README.md", "modified"), change("src/lib/a.ts", "untracked")], "");
    expect([...changed]).toEqual([["README.md", "modified"], ["src/lib/a.ts", "untracked"]]);
    expect(["src", "src/lib", "docs"].map((path) => leading.has(path))).toEqual([true, true, false]);
  });

  it("starts at the folder of the thread, further down in the repository", () => {
    const { changed, leading } = changesIn([change("packages/app/src/a.ts", "modified")], "packages/app/");
    expect([changed.get("src/a.ts"), leading.has("src"), leading.has("packages")]).toEqual(["modified", true, false]);
  });

  it("leads to no deleted file, which the tree does not show", () => {
    const { changed, leading } = changesIn([change("old/gone.ts", "deleted")], "");
    expect([changed.size, leading.has("old")]).toEqual([0, false]);
  });
});

describe("arrow keys of the tree", () => {
  const rows = [
    { entry: dir("src"), depth: 0 },
    { entry: dir("src/lib"), depth: 1 },
    { entry: file("src/main.ts"), depth: 1 },
    { entry: file("README.md"), depth: 0 },
  ];
  const open = new Set(["src"]);
  const step = (key: string, i: number) => treeStep(key, rows, i, open);

  it("stops at both ends", () => {
    expect([step("ArrowUp", 0), step("ArrowDown", 0), step("ArrowDown", 3), step("Home", 2), step("End", 0)]).toEqual([0, 1, 3, 0, 3]);
  });

  it("opens a folder, then enters it", () => {
    expect([step("ArrowRight", 1), step("ArrowRight", 0), step("ArrowRight", 2)]).toEqual(["toggle", 1, 2]);
  });

  it("goes back to the folder, then closes it", () => {
    expect([step("ArrowLeft", 2), step("ArrowLeft", 0), step("ArrowLeft", 3)]).toEqual([0, "toggle", 3]);
  });

  it("leaves the other keys alone", () => {
    expect([step("Enter", 0), step("a", 0)]).toEqual([null, null]);
  });
});
