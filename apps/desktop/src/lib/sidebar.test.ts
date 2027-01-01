import { describe, expect, it } from "vitest";
import type { Comparison, Thread } from "@yume/protocol";
import { agentState, ancestorsOf, displayProject, familyOf, familyState, finishedSince, foldTree, holdOrder, numberedThread, projectRows, prunePins, rowAt, rowsOf, rowState, rowTops, sidebarGroups, standIn, switchTargets, toggleId, treeKey, withActivity } from "./sidebar.ts";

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
    expect(sidebarGroups(threads, [], ["0", "3000"]).pinned.map((g) => g.threads.length)).toEqual([6000]);
    expect(sidebarGroups(threads, [], ["3000"]).pinned.map((g) => g.threads.length)).toEqual([6000]);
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
    expect(pinned.map((g) => keysOf(g.threads))).toEqual([["sub", "root"]]);
    expect(keys(recent)).toEqual(["other"]);
  });

  it("keeps the whole family together in Pinned when a child or grandchild is pinned", () => {
    const threads = [
      thread("grandchild", { parentThreadId: "child", createdAt: 2 }),
      thread("child", { parentThreadId: "parent", createdAt: 1 }),
      thread("parent", { createdAt: 0 }),
      thread("first"),
      thread("second"),
    ];
    for (const pin of ["child", "grandchild"]) {
      const { pinned, recent } = sidebarGroups(threads, [], ["first", pin, "second"]);
      expect(keys(pinned)).toEqual(["first", "parent", "second"]);
      expect(keys(recent)).toEqual([]);
      const rows = rowsOf(pinned, [], () => false);
      expect(rows.map((r) => ("thread" in r ? [r.key, r.depth, r.children] : [r.key]))).toEqual([
        ["first", 0, 0], ["parent", 0, 2], ["child", 1, 1], ["grandchild", 2, 0], ["second", 0, 0],
      ]);
    }
    const both = sidebarGroups(threads, [], ["first", "grandchild", "second", "parent"]);
    expect(keys(both.pinned)).toEqual(["first", "parent", "second"]);
    expect(both.recent).toEqual([]);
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

describe("foldTree", () => {
  const sub = (id: string, parentThreadId: string, more: Partial<Thread> = {}) => thread(id, { parentThreadId, ...more });
  // root > a > (a1, a2), b, c > c1, then a thread of its own.
  const rows = [
    { thread: thread("root"), depth: 0 },
    { thread: sub("a", "root"), depth: 1 },
    { thread: sub("a1", "a", { status: "running" }), depth: 2 },
    { thread: sub("a2", "a", { status: "compacting" }), depth: 2 },
    { thread: sub("b", "root", { status: "running" }), depth: 1 },
    { thread: sub("c", "root"), depth: 1 },
    { thread: sub("c1", "c"), depth: 2 },
    { thread: thread("other"), depth: 0 },
  ];
  const shown = (folded: string[]) => foldTree(rows, new Set(folded));
  const ids = (list: { thread: Thread }[]) => list.map((row) => row.thread.id);

  it("counts every sub-agent under a thread, at any depth, and the ones at work", () => {
    expect(shown([]).map((r) => [r.thread.id, r.children, r.working])).toEqual([
      ["root", 6, 3], ["a", 2, 2], ["a1", 0, 0], ["a2", 0, 0], ["b", 0, 0], ["c", 1, 0], ["c1", 0, 0], ["other", 0, 0],
    ]);
  });

  it("hides the sub-agents of a folded thread, and keeps them at hand for its summary", () => {
    const list = shown(["a"]);
    expect(ids(list)).toEqual(["root", "a", "b", "c", "c1", "other"]);
    expect(list[1]).toMatchObject({ folded: true, children: 2, working: 2 });
    expect(keysOf(list[1]!.inside)).toEqual(["a1", "a2"]);
    expect(list[0]).toMatchObject({ folded: false, inside: [] });
  });

  it("folds a whole family, and brings a folded branch back as it was", () => {
    expect(ids(shown(["root", "a"]))).toEqual(["root", "other"]);
    expect(keysOf(shown(["root", "a"])[0]!.inside)).toEqual(["a", "a1", "a2", "b", "c", "c1"]);
    expect(ids(shown(["a"]))).not.toContain("a1");
  });

  it("does not fold a thread that has nothing under it", () => {
    expect(shown(["other"]).at(-1)).toMatchObject({ folded: false });
  });

  it("carries a guide line down to the last sub-agent of each level", () => {
    const guides = (folded: string[]) => Object.fromEntries(shown(folded).map((r) => [r.thread.id, r.guides]));
    expect(guides([])).toEqual({ root: [], a: [true], a1: [true, true], a2: [true, false], b: [true], c: [false], c1: [false, false], other: [] });
    expect(guides(["a"]).a).toEqual([true]);
  });

  it("stops indenting after the third level", () => {
    const chain = Array.from({ length: 5 }, (_, depth) => ({ thread: thread(String(depth)), depth }));
    expect(foldTree(chain, new Set()).map((r) => r.guides)).toEqual([[], [false], [false, false], [false, false, true], [false, false, false]]);
  });
});

describe("rowsOf with folded sub-agents", () => {
  const agents = Array.from({ length: 12 }, (_, i) => thread(`agent-${i}`, { parentThreadId: "root", createdAt: i, status: i === 4 ? "running" : "idle" }));
  const { recent } = sidebarGroups([thread("root"), ...agents, thread("other")], [], []);

  it("shows a dozen sub-agents in the order they were started, or a single row", () => {
    expect(keys(rowsOf(recent, [], () => false))).toEqual(["root", ...agents.map((t) => t.id), "other"]);
    const rows = rowsOf(recent, [], () => false, new Set(["root"]));
    expect(keys(rows)).toEqual(["root", "other"]);
    expect(rows[0]).toMatchObject({ children: 12, working: 1, folded: true });
  });

  it("leaves the folded ones out of the keyboard shortcuts", () => {
    expect(switchTargets(rowsOf(recent, [], () => false, new Set(["root"]))).map((x) => x.id)).toEqual(["root", "other"]);
  });
});

describe("agentState", () => {
  it("tells what a sub-agent is up to, a question first", () => {
    expect(agentState(thread("a", { status: "running" }), true)).toBe("waiting");
    expect(agentState(thread("a", { status: "running" }), false)).toBe("running");
    expect(agentState(thread("a", { status: "compacting" }), false)).toBe("running");
    expect(agentState(thread("a", { status: "error" }), false)).toBe("failed");
    expect(agentState(thread("a"), false)).toBe("done");
    expect(agentState(thread("a", { archivedAt: 1 }), false)).toBe("archived");
  });
});

describe("familyState", () => {
  it("sums up folded sub-agents by the most pressing one", () => {
    const failed = thread("failed", { status: "error" });
    const running = thread("running", { status: "running" });
    expect(familyState([thread("done"), failed, running], new Set(["done"]))).toBe("waiting");
    expect(familyState([thread("done"), failed, running], new Set())).toBe("running");
    expect(familyState([thread("done"), failed], new Set())).toBe("failed");
    expect(familyState([thread("done")], new Set())).toBe("done");
  });
});

describe("treeKey", () => {
  const row = (key: string, depth: number, children = 0, folded = false) => ({ key, depth, children, folded });
  const rows = [row("root", 0, 3), row("a", 1, 1), row("a1", 2), row("b", 1), row("shut", 0, 2, true), { key: "comparison" }];

  it("goes from row to row, and stops at both ends", () => {
    expect(treeKey(rows, "root", "ArrowDown")).toEqual({ focus: "a" });
    expect(treeKey(rows, "a", "ArrowUp")).toEqual({ focus: "root" });
    expect(treeKey(rows, "root", "ArrowUp")).toBeNull();
    expect(treeKey(rows, "comparison", "ArrowDown")).toBeNull();
    expect(treeKey(rows, "b", "Home")).toEqual({ focus: "root" });
    expect(treeKey(rows, "a", "End")).toEqual({ focus: "comparison" });
  });

  it("unfolds, then goes in with the right arrow", () => {
    expect(treeKey(rows, "shut", "ArrowRight")).toEqual({ fold: "shut", on: false });
    expect(treeKey(rows, "root", "ArrowRight")).toEqual({ focus: "a" });
    expect(treeKey(rows, "b", "ArrowRight")).toBeNull();
  });

  it("folds, or goes back to the parent with the left arrow", () => {
    expect(treeKey(rows, "root", "ArrowLeft")).toEqual({ fold: "root", on: true });
    expect(treeKey(rows, "a1", "ArrowLeft")).toEqual({ focus: "a" });
    expect(treeKey(rows, "b", "ArrowLeft")).toEqual({ focus: "root" });
    expect(treeKey(rows, "shut", "ArrowLeft")).toBeNull();
    expect(treeKey(rows, "comparison", "ArrowLeft")).toBeNull();
  });

  it("leaves the other keys and unknown rows alone", () => {
    expect(treeKey(rows, "root", "Enter")).toBeNull();
    expect(treeKey(rows, "gone", "ArrowDown")).toBeNull();
  });
});

describe("the place of a folded sub-agent", () => {
  const threads = [thread("root"), thread("a", { parentThreadId: "root" }), thread("a1", { parentThreadId: "a" }), thread("x", { parentThreadId: "y" }), thread("y", { parentThreadId: "x" })];

  it("finds the threads above one, the closest first, even in a cycle", () => {
    expect(ancestorsOf(threads, "a1")).toEqual(["a", "root"]);
    expect(ancestorsOf(threads, "root")).toEqual([]);
    expect(ancestorsOf(threads, "gone")).toEqual([]);
    expect(ancestorsOf(threads, "x")).toEqual(["y"]);
  });

  it("is the closest thread still on screen", () => {
    const on = (...ids: string[]) => ids.map((id) => ({ id }));
    expect(standIn(on("root", "a", "a1"), threads, "a1")).toBe("a1");
    expect(standIn(on("root", "a"), threads, "a1")).toBe("a");
    expect(standIn(on("root"), threads, "a1")).toBe("root");
    expect(standIn(on("other"), threads, "a1")).toBe("a1");
    expect(standIn(on("root"), threads, null)).toBeNull();
  });
});

describe("the height of rows", () => {
  const rows = [{ key: "root", depth: 0 }, { key: "a", depth: 1 }, { key: "b", depth: 2 }, { key: "comparison" }];
  const tops = rowTops(rows, { row: 33, under: 42 });

  it("gives sub-agents a second line", () => {
    expect(tops).toEqual([0, 33, 75, 117, 150]);
    expect(rowTops([], { row: 33, under: 42 })).toEqual([0]);
  });

  it("finds the row at a height, within the list", () => {
    expect([-20, 0, 32, 33, 74, 75, 149, 150, 900].map((y) => rowAt(tops, y))).toEqual([0, 0, 0, 1, 1, 2, 3, 3, 3]);
    expect(rowAt([0], 10)).toBe(0);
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

  it("reveals filter matches behind collapsed project headings without changing the saved folds", () => {
    const folded = new Set(["q"]);
    const matching = rowsOf(withActivity(recent, "working", new Set(), new Set()), comparisons, () => true);
    const filteredView = projectRows(matching, folded, [], true);
    expect(keys(filteredView)).toEqual(["project:q", "root", "child"]);
    expect(filteredView[0]).toMatchObject({ projectId: "q", folded: false });
    expect(folded.has("q")).toBe(true);
    expect(keys(projectRows(rows, folded))).toEqual(["project:p", "cmp", "a", "b", "last", "project:q"]);
  });

  it("finds the displayed project heading for cross-project children and grandchildren", () => {
    const family = [
      thread("grandchild", { projectId: "r", parentThreadId: "child", createdAt: 2 }),
      thread("child", { projectId: "q", parentThreadId: "root", createdAt: 1 }),
      thread("root", { projectId: "p", createdAt: 0 }),
      thread("a", { projectId: "q" }),
      thread("b", { projectId: "r" }),
    ];
    const cmp = [{ ...comparison("cmp", "a", "b"), projectId: "p" }];
    const { recent: grouped } = sidebarGroups(family, cmp, []);
    expect(displayProject(grouped, "root")).toBe("p");
    expect(displayProject(grouped, "child")).toBe("p");
    expect(displayProject(grouped, "grandchild")).toBe("p");
    expect(displayProject(grouped, "b")).toBe("p");
    expect(displayProject(grouped, "cmp")).toBe("p");
    expect(displayProject(grouped, "missing")).toBeNull();
    expect(displayProject(grouped, null)).toBeNull();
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
