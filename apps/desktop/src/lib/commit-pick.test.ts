import { describe, expect, it } from "vitest";
import type { GitFileChange } from "@yume/protocol";
import { pickFiles, toggleFile } from "./commit-pick.ts";

const files = ["a.ts", "b.ts", "c.ts"].map((path): GitFileChange => ({ path, status: "modified", staged: false, additions: 1, deletions: 0 }));

describe("files of the next commit", () => {
  it("are all of them at first, without naming any", () => {
    expect(pickFiles(files, new Set())).toEqual({ count: 3 });
  });

  it("are named once one is left out", () => {
    const leftOut = toggleFile(new Set(), "b.ts");
    expect(pickFiles(files, leftOut)).toEqual({ count: 2, paths: ["a.ts", "c.ts"] });
    expect(pickFiles(files, toggleFile(leftOut, "b.ts"))).toEqual({ count: 3 });
  });

  it("ignore a file left out that has no changes any more", () => {
    expect(pickFiles(files, new Set(["gone.ts"]))).toEqual({ count: 3 });
  });

  it("can be none", () => {
    expect(pickFiles(files, new Set(files.map((f) => f.path)))).toEqual({ count: 0, paths: [] });
  });
});
