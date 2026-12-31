import { describe, expect, it } from "vitest";
import type { GitFileChange } from "@yume/protocol";
import { reviewPatch } from "./review-patch.ts";

const file: GitFileChange = { path: "now.txt", oldPath: "A.txt", status: "renamed", staged: false, additions: 1, deletions: 1 };
const working = { status: { branch: "topic", at: 1, revision: "index" }, head: "tip", baseHead: "base" };

describe("A patch belongs to its exact source", () => {
  it("replaces a previous rename even when the new name and timestamp match", () => {
    const first = reviewPatch("thread", file, false, undefined, working);
    for (const oldPath of ["B.txt", undefined]) {
      const next = reviewPatch("thread", { ...file, oldPath }, false, undefined, working);
      expect(next.key).not.toEqual(first.key);
      expect(next.source.oldPath).toBe(oldPath);
    }
  });

  it("does not share patches across threads, commits or working changes", () => {
    const requests = [
      reviewPatch("one", file, true, "commit-a"),
      reviewPatch("one", file, true, "commit-b"),
      reviewPatch("one", file, false, undefined, working),
      reviewPatch("one", file, true, undefined, working),
      reviewPatch("two", file, true, undefined, working),
    ];
    expect(new Set(requests.map((r) => r.key)).size).toBe(requests.length);
  });

  it("tracks the revision of the selected side without resetting on a routine poll", () => {
    const changed = { ...working, status: { ...working.status, revision: "other" } };
    const later = { ...working, status: { ...working.status, at: 2 } };
    const patch = (committed: boolean, tree = working) => reviewPatch("thread", file, committed, undefined, tree);
    expect(patch(false, later)).toEqual(patch(false));
    expect(patch(true, later)).toEqual(patch(true));
    expect(patch(false, changed).key).not.toBe(patch(false).key);
    expect(patch(true, changed)).toEqual(patch(true));
    expect(patch(true, { ...working, head: "other" }).key).not.toBe(patch(true).key);
    expect(patch(true, { ...working, baseHead: "other" }).key).not.toBe(patch(true).key);
  });

  it("refreshes older daemons periodically and invalidates changes to file metadata", () => {
    const request = (at: number, patch: Partial<GitFileChange> = {}) =>
      reviewPatch("thread", { ...file, ...patch }, false, undefined, { status: { branch: "topic", at } });
    expect(request(2).poll).not.toBe(request(1).poll);
    expect(request(2).key).toBe(request(1).key);
    expect(request(1, { deletions: 2 }).key).not.toBe(request(1).key);
    expect(request(1, { staged: true }).key).not.toBe(request(1).key);
  });
});
