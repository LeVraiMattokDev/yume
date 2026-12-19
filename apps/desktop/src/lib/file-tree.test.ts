import type { FileEntry } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { flatten, type Folder, MAX_DEPTH } from "./file-tree.ts";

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
