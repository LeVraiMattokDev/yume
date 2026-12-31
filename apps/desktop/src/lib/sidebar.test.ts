import { describe, expect, it } from "vitest";
import type { Comparison, Thread } from "@yume/protocol";
import { familyOf, finishedSince, holdOrder, numberedThread, projectRows, prunePins, rowsOf, rowState, sidebarGroups, switchTargets, toggleId, withActivity } from "./sidebar.ts";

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
  it("can list, pin and archive a long chain of sub-agents in either order", () => {
    const threads = Array.from({ length: 6000 }, (_, i) => thread(String(i), { parentThreadId: i ? String(i - 1) : null }));
    const root = threads[0]!;
    const latest = [...threads].reverse();
    const { recent } = sidebarGroups(latest, [], []);
    expect(keys(recent)).toEqual([root.id]);
    const rows = rowsOf(recent, [], () => false);
    expect(rows).toHaveLength(threads.length);
    expect(rows.at(-1)).toMatchObject({ key: "5999", depth: 5999 });
    expect(sidebarGroups(threads, [], ["0", "3000"]).pinned.map((g) => g.threads.length)).toEqual([3000, 3000]);
    expect(familyOf(latest, root)).toEqual(threads);
  });

  it("shows each thread once even with a cycle in the parent links", () => {
    const threads = [thread("child", { parentThreadId: "a" }), thread("a", { parentThreadId: "b" }), thread("b", { parentThreadId: "a" })];
    const { recent } = sidebarGroups(threads, [], []);
    expect(keys(rowsOf(recent, [], () => false)).sort()).toEqual(["a", "b", "child"]);
    expect(keysOf(familyOf(threads, threads[1]!)).sort()).toEqual(["a", "b", "child"]);
  });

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

describe("thread views", () => {
  const comparisons = [{ ...comparison("cmp", "a", "b"), projectId: "p" }];
  const threads = [
    thread("a"), thread("child", { parentThreadId: "root", status: "compacting" }),
    thread("b", { status: "error" }), thread("root", { projectId: "q" }), thread("last"),
  ];
  const { recent } = sidebarGroups(threads, comparisons, []);
  const rows = rowsOf(recent, comparisons, () => true);

  it("keeps context when only a child or one contender matches", () => {
    const waiting = new Set(["child"]);
    const fresh = new Set(["a", "last"]);
    expect(keys(withActivity(recent, "all", waiting, fresh))).toEqual(["cmp", "root", "last"]);
    expect(keys(withActivity(recent, "attention", waiting, fresh))).toEqual(["cmp", "root"]);
    expect(keys(withActivity(recent, "unread", waiting, fresh))).toEqual(["cmp", "last"]);
    expect(keysOf(withActivity(recent, "working", waiting, fresh)[0]!.threads)).toEqual(["child", "root"]);
  });

  it("groups by the most recent family, counting roots and comparisons once", () => {
    const view = projectRows(rows, new Set(), ["q", "r"]);
    expect(keys(view)).toEqual(["project:p", "cmp", "a", "b", "last", "project:q", "root", "child", "project:r"]);
    expect(view[0]).toMatchObject({ count: 2, folded: false });
    expect(view.at(-1)).toMatchObject({ count: 0 });
  });

  it("leaves headings and folded projects out of keyboard navigation", () => {
    const view = projectRows(rows, new Set(["q"]));
    expect(keys(view)).toEqual(["project:p", "cmp", "a", "b", "last", "project:q"]);
    expect(switchTargets(view)).toEqual([{ id: "cmp", comparison: true }, { id: "last", comparison: false }]);
  });
});

describe("thread numbers", () => {
  const one = { id: "one", comparison: false };
  const two = { id: "two", comparison: true };
  const three = { id: "three", comparison: false };
  const held = [one, two];

  it("keeps numbers on the same thread or comparison while new activity changes the order", () => {
    const updated = [three, two, one];
    expect(numberedThread(updated, held, 1)).toEqual(one);
    expect(numberedThread(updated, held, 2)).toEqual(two);
    expect(numberedThread(updated, held, 3)).toBeUndefined();
    expect(numberedThread(updated, null, 1)).toEqual(three);
  });

  it("leaves a gap for a row that was archived, folded away or replaced", () => {
    expect(numberedThread([two], held, 1)).toBeUndefined();
    expect(numberedThread([two], held, 2)).toEqual(two);
    expect(numberedThread([{ ...two, comparison: false }], held, 2)).toBeUndefined();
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

describe("finishedSince", () => {
  const running = (id: string, more: Partial<Thread> = {}) => thread(id, { status: "running", ...more });

  it("tells the threads whose turn ended, well or not", () => {
    const before = [running("done"), running("failed"), running("still"), thread("quiet")];
    const now = [thread("done"), thread("failed", { status: "error" }), running("still"), thread("quiet"), thread("new")];
    expect(finishedSince(before, now)).toEqual(["done", "failed"]);
  });

  it("leaves out what the user does not wait for", () => {
    const apart: Partial<Thread>[] = [{ parentThreadId: "root" }, { bakuId: "baku" }, { archivedAt: 1 }];
    expect(finishedSince(apart.map((more, i) => running(`${i}`, more)), apart.map((more, i) => thread(`${i}`, more)))).toEqual([]);
  });
});

describe("rowState", () => {
  const none = new Set<string>();
  const failed = thread("failed", { status: "error" });

  it("tells the most pressing thing first", () => {
    const list = [thread("a", { status: "running" }), thread("b"), failed];
    expect(rowState(list, new Set(["b"]), new Set(["b"]))).toBe("waiting");
    expect(rowState(list, none, new Set(["b"]))).toBe("running");
    expect(rowState([thread("b"), failed], none, new Set(["b"]))).toBe("unread");
    expect(rowState([thread("b")], none, none)).toBeNull();
  });

  it("counts a comparison as failed when no contender made it", () => {
    expect(rowState([failed], none, new Set(["failed"]))).toBe("failed");
    expect(rowState([failed, thread("b")], none, none)).toBeNull();
    expect(rowState([], none, none)).toBeNull();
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
