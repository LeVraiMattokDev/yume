import type { Comparison, Thread } from "@yume/protocol";
import { groupThreads, type ThreadGroup } from "./compare.ts";

/** Adds the id when missing, removes it when present; `on` forces one way. New ids go first. */
export function toggleId(list: readonly string[], id: string, on?: boolean): string[] {
  const has = list.includes(id);
  const want = on ?? !has;
  if (want === has) return [...list];
  return want ? [id, ...list] : list.filter((x) => x !== id);
}

/** Pins kept only for threads that still exist (the saved list does not grow forever). */
export function prunePins(pinned: readonly string[], ids: Iterable<string>): string[] {
  const known = new Set(ids);
  return pinned.filter((id) => known.has(id));
}

/** Threads whose turn ended since `before`. A sub-agent answers to another agent, and the Bakus tell their news on their own. */
export function finishedSince(before: readonly Thread[], now: readonly Thread[]): string[] {
  const running = new Set(before.filter((t) => t.status === "running").map((t) => t.id));
  return now.filter((t) => running.has(t.id) && t.status !== "running" && !t.archivedAt && !t.parentThreadId && !t.bakuId).map((t) => t.id);
}

export const isAtWork = (t: Thread) => t.status === "running" || t.status === "compacting";

export type RowState = "waiting" | "running" | "failed" | "unread";

/** The most pressing thing to tell about a thread, or about the contenders of a comparison. */
export function rowState(threads: readonly Thread[], waiting: ReadonlySet<string>, unread: ReadonlySet<string>): RowState | null {
  if (threads.some((t) => waiting.has(t.id))) return "waiting";
  if (threads.some(isAtWork)) return "running";
  if (threads.length && threads.every((t) => t.status === "error")) return "failed";
  return threads.some((t) => unread.has(t.id)) ? "unread" : null;
}

function childrenOf(threads: Thread[]) {
  const children = new Map<string, Thread[]>();
  for (const thread of threads) {
    if (!thread.parentThreadId) continue;
    const siblings = children.get(thread.parentThreadId) ?? [];
    siblings.push(thread);
    children.set(thread.parentThreadId, siblings);
  }
  return children;
}

/** Walk each family once, even when an imported parent link points back to its own branch. */
function walkFamilies(roots: Thread[], children: Map<string, Thread[]>) {
  const rows: { thread: Thread; depth: number; children: Thread[] }[] = [];
  const visited = new Set<string>();
  const stack = roots.map((thread) => ({ thread, depth: 0 })).reverse();
  while (stack.length) {
    const { thread, depth } = stack.pop()!;
    if (visited.has(thread.id)) continue;
    visited.add(thread.id);
    const next = children.get(thread.id) ?? [];
    rows.push({ thread, depth, children: next });
    for (let i = next.length - 1; i >= 0; i--) stack.push({ thread: next[i]!, depth: depth + 1 });
  }
  return rows;
}

/** A thread and the ones it started, at any depth, among `threads`. */
export function familyOf(threads: Thread[], root: Thread): Thread[] {
  return walkFamilies([root], childrenOf(threads)).map((row) => row.thread);
}

export interface SidebarGroups {
  /** Newest pin first. A pinned contender is also in its comparison, which stays whole. */
  pinned: ThreadGroup[];
  /** Latest activity first. */
  recent: ThreadGroup[];
  /** Last archived first. */
  archived: ThreadGroup[];
}

/** Every thread of the sidebar, whatever its project. `threads`: latest activity first. */
export function sidebarGroups(threads: Thread[], comparisons: Comparison[], pins: readonly string[]): SidebarGroups {
  const contenders = new Set(comparisons.flatMap((c) => c.threadIds));
  const open = threads.filter((t) => !t.archivedAt);
  const pinIds = new Set(pins);
  const byId = new Map(open.map((t) => [t.id, t]));
  const children = childrenOf(pinIds.size ? open.filter((t) => !pinIds.has(t.id)) : []);
  const pinned = [...pinIds].flatMap((id): ThreadGroup[] => {
    const thread = byId.get(id);
    if (!thread) return [];
    return [{ key: id, threads: contenders.has(id) ? [thread] : walkFamilies([thread], children).map((row) => row.thread) }];
  });
  const above = new Set(pinned.flatMap((g) => g.threads.map((t) => t.id)).filter((id) => !contenders.has(id)));

  const archived = threads.filter((t) => t.archivedAt).sort((a, b) => b.archivedAt! - a.archivedAt!);
  const put = new Set(archived.map((t) => t.id));
  return {
    pinned,
    recent: groupThreads(open.filter((t) => !above.has(t.id)), comparisons),
    // A comparison moves once all its contenders are archived; until then they are there one by one.
    archived: groupThreads(archived, comparisons.filter((c) => c.threadIds.every((id) => put.has(id)))),
  };
}

/**
 * The order on screen while the user is about to click: groups keep their place whatever their
 * activity, and one that comes back (reopened, unpinned) goes after its neighbor.
 */
export function holdOrder<T extends { key: string }>(groups: T[], held: readonly string[]): T[] {
  const place = new Map(held.map((key, i) => [key, i]));
  const kept = groups.filter((g) => place.has(g.key)).sort((a, b) => place.get(a.key)! - place.get(b.key)!);
  groups.forEach((g, i) => {
    if (!place.has(g.key)) kept.splice(i ? kept.indexOf(groups[i - 1]!) + 1 : 0, 0, g);
  });
  return kept;
}

export interface ThreadRowData {
  key: string;
  thread: Thread;
  /** How far under the thread that started it. */
  depth: number;
  /** Sub-threads right under it, and how many of them work. */
  children: number;
  working: number;
  /** In a comparison: which contender it is. */
  place?: number;
  /** Away from its comparison: the title tells which one it belongs to. */
  apart: boolean;
  /** Under the row of its comparison. */
  nested: boolean;
}

export interface CompareRowData {
  key: string;
  comparison: Comparison;
  threads: Thread[];
  unfolded: boolean;
}

export type SidebarRow = ThreadRowData | CompareRowData;

export const activityFilters = ["all", "working", "attention", "unread"] as const;
export type ActivityFilter = (typeof activityFilters)[number];

/** Keep the family or comparison around a matching thread, including folded contenders. */
export function withActivity(groups: ThreadGroup[], filter: ActivityFilter, waiting: ReadonlySet<string>, unread: ReadonlySet<string>): ThreadGroup[] {
  if (filter === "all") return groups;
  return groups.filter(({ threads }) => threads.some((thread) => {
    if (filter === "working") return isAtWork(thread);
    if (filter === "attention") return waiting.has(thread.id) || thread.status === "error";
    return unread.has(thread.id);
  }));
}

export interface ProjectHeading {
  key: string;
  projectId: string;
  count: number;
  folded: boolean;
}

/** Project headings participate in the same virtual list as threads, even with many projects. */
export function projectRows(rows: SidebarRow[], folded: ReadonlySet<string>, alsoShow: string[] = []): (ProjectHeading | SidebarRow)[] {
  const sections = new Map<string, { rows: SidebarRow[]; count: number }>();
  let section: { rows: SidebarRow[]; count: number } | undefined;
  for (const row of rows) {
    if (!section || "comparison" in row || (!row.nested && !row.depth)) {
      const projectId = "comparison" in row ? row.comparison.projectId : row.thread.projectId;
      section = sections.get(projectId) ?? { rows: [], count: 0 };
      section.count++;
      sections.set(projectId, section);
    }
    section.rows.push(row);
  }
  for (const id of alsoShow) if (!sections.has(id)) sections.set(id, { rows: [], count: 0 });
  return [...sections].flatMap(([projectId, { rows, count }]) => {
    const closed = folded.has(projectId);
    return [{ key: `project:${projectId}`, projectId, count, folded: closed }, ...(closed ? [] : rows)];
  });
}

/** Lines of a list: sub-threads under their parent, contenders under their comparison while it is unfolded. */
export function rowsOf(groups: ThreadGroup[], comparisons: Comparison[], unfolded: (group: ThreadGroup) => boolean): SidebarRow[] {
  const placeOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id, place) => [id, place] as const)));
  return groups.flatMap((group): SidebarRow[] => {
    const { key, comparison, threads } = group;
    const rows = treeOf(threads).map(({ thread, depth, children }) => ({
      key: thread.id,
      thread,
      depth,
      children: children.length,
      working: children.filter((c) => c.status === "running").length,
      place: placeOf.get(thread.id),
      apart: !comparison,
      nested: Boolean(comparison),
    }));
    if (!comparison) return rows;
    const open = unfolded(group);
    return [{ key, comparison, threads, unfolded: open }, ...(open ? rows : [])];
  });
}

/** Sub-threads in the order they were started, so that a tree stays still while its agents work. */
export function treeOf(list: Thread[]): { thread: Thread; depth: number; children: Thread[] }[] {
  if (list.length === 1) return [{ thread: list[0]!, depth: 0, children: [] }];
  const ids = new Set(list.map((t) => t.id));
  const children = childrenOf(list);
  for (const siblings of children.values()) siblings.sort((a, b) => a.createdAt - b.createdAt);
  const roots = list.filter((t) => !t.parentThreadId || !ids.has(t.parentThreadId));
  // A cycle has no root. Keep its rows accessible after the intact families.
  return walkFamilies([...roots, ...list], children);
}

export interface SwitchTarget {
  id: string;
  comparison: boolean;
}

/** A hidden or archived row leaves a gap until the modifier is released. */
export function numberedThread(rows: readonly SwitchTarget[], held: readonly SwitchTarget[] | null, digit: number) {
  const target = (held ?? rows)[digit - 1];
  if (!target || !held) return target;
  return rows.find((row) => row.id === target.id && row.comparison === target.comparison);
}

/** What Mod+1..9 and Alt+Up/Down go through: every row, a comparison counting for one. */
export function switchTargets(rows: (SidebarRow | ProjectHeading)[]): SwitchTarget[] {
  return rows.flatMap((row): SwitchTarget[] => {
    if ("comparison" in row) return [{ id: row.key, comparison: true }];
    return "projectId" in row || row.nested ? [] : [{ id: row.key, comparison: false }];
  });
}
