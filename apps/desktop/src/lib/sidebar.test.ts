import { describe, expect, it } from "vitest";
import type { Comparison, Thread } from "@yume/protocol";
import { familyOf, holdOrder, prunePins, rowsOf, sidebarGroups, switchTargets, toggleId } from "./sidebar.ts";

const thread = (id: string, more: Partial<Thread> = {}) => ({ id, projectId: "p", status: "idle", archivedAt: null, parentThreadId: null, createdAt: 0, ...more }) as Thread;
const comparison = (id: string, ...threadIds: string[]) => ({ id, threadIds }) as Comparison;
const keysOf = (list: Thread[]) => list.map((t) => t.id);
const keys = (list: { key: string }[]) => list.map((x) => x.key);

describe("toggleId", () => {
  it("adds new ids first and removes present ones", () => {
    expect(toggleId(["a"], "b")).toEqual(["b", "a"]);
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
  });

  it("forces one way without duplicates", () => {
    expect(toggleId(["a"], "a", true)).toEqual(["a"]);
    expect(toggleId(["a"], "b", false)).toEqual(["a"]);
  });
});

describe("sidebarGroups", () => {
  it("lists every project in one go, pins on top in pin order", () => {
    const threads = [thread("1", { projectId: "a" }), thread("2", { projectId: "b" }), thread("3", { projectId: "a" })];
    const { pinned, recent } = sidebarGroups(threads, [], ["3", "gone", "2"]);
    expect(keys(pinned)).toEqual(["3", "2"]);
    expect(keys(recent)).toEqual(["1"]);
  });

  it("puts a thread where its most recent sub-thread is, and pins it with them", () => {
    const threads = [thread("sub", { parentThreadId: "root" }), thread("other"), thread("root")];
    expect(sidebarGroups(threads, [], []).recent.map((g) => keysOf(g.threads))).toEqual([["sub", "root"], ["other"]]);
    const { pinned, recent } = sidebarGroups(threads, [], ["root"]);
    expect(pinned.map((g) => keysOf(g.threads))).toEqual([["root", "sub"]]);
    expect(keys(recent)).toEqual(["other"]);
  });

  it("leaves a pinned contender in its comparison too", () => {
    const { pinned, recent } = sidebarGroups([thread("a"), thread("b")], [comparison("cmp", "a", "b")], ["b"]);
    expect(keys(pinned)).toEqual(["b"]);
    expect(recent.map((g) => keysOf(g.threads))).toEqual([["a", "b"]]);
  });

  it("archives a comparison once all its contenders are, the last archived first", () => {
    const threads = [thread("a", { archivedAt: 1 }), thread("b", { archivedAt: 2 }), thread("c", { archivedAt: 3 }), thread("d"), thread("e", { archivedAt: 9 })];
    const { recent, archived } = sidebarGroups(threads, [comparison("done", "a", "b"), comparison("half", "c", "d")], ["e"]);
    expect(keys(recent)).toEqual(["half"]);
    expect(keys(archived)).toEqual(["e", "c", "done"]);
  });
});

describe("rowsOf", () => {
  const threads = [thread("late", { parentThreadId: "b", createdAt: 2 }), thread("early", { parentThreadId: "b", createdAt: 1, status: "running" }), thread("b"), thread("a"), thread("alone")];
  const comparisons = [comparison("cmp", "a", "b")];
  const { recent } = sidebarGroups(threads, comparisons, []);

  it("folds a comparison to one row, and shows its contenders with their sub-threads once open", () => {
    expect(keys(rowsOf(recent, comparisons, () => false))).toEqual(["cmp", "alone"]);
    const rows = rowsOf(recent, comparisons, () => true);
    expect(keys(rows)).toEqual(["cmp", "a", "b", "early", "late", "alone"]);
    expect(rows[2]).toMatchObject({ place: 1, depth: 0, children: 2, working: 1, nested: true, apart: false });
    expect(rows[3]).toMatchObject({ depth: 1, nested: true });
    expect(rows[3]).not.toHaveProperty("place", expect.anything());
  });

  it("counts a comparison for one when going from row to row", () => {
    expect(switchTargets(rowsOf(recent, comparisons, () => true))).toEqual([
      { id: "cmp", comparison: true },
      { id: "alone", comparison: false },
    ]);
  });
});

describe("holdOrder", () => {
  const list = (...ids: string[]) => ids.map((key) => ({ key }));

  it("keeps the places, whatever moved, came back or left", () => {
    expect(keys(holdOrder(list("c", "a", "b"), ["a", "b", "c"]))).toEqual(["a", "b", "c"]);
    expect(keys(holdOrder(list("c", "a"), ["a", "b", "c"]))).toEqual(["a", "c"]);
    expect(keys(holdOrder(list("a", "back", "b"), ["b", "a"]))).toEqual(["b", "a", "back"]);
    expect(keys(holdOrder(list("back", "more", "a"), ["a"]))).toEqual(["back", "more", "a"]);
  });
});

describe("familyOf", () => {
  it("goes down to the threads of its sub-threads", () => {
    const threads = [thread("root"), thread("sub", { parentThreadId: "root" }), thread("deep", { parentThreadId: "sub" }), thread("other")];
    expect(keysOf(familyOf(threads, threads[0]!))).toEqual(["root", "sub", "deep"]);
  });
});

describe("prunePins", () => {
  it("prunes pins of deleted threads", () => {
    expect(prunePins(["a", "b", "c"], ["c", "a"])).toEqual(["a", "c"]);
  });
});
