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

export type AgentState = "waiting" | "running" | "failed" | "done" | "archived";

/** What a sub-agent is up to. `waiting`: it asked something and stands still until it is answered. */
export function agentState(thread: Thread, waiting: boolean): AgentState {
  if (waiting) return "waiting";
  if (isAtWork(thread)) return "running";
  if (thread.status === "error") return "failed";
  return thread.archivedAt ? "archived" : "done";
}

/** The most pressing thing among folded sub-agents, for the row that stands for them. */
export function familyState(threads: readonly Thread[], waiting: ReadonlySet<string>): AgentState {
  const states = new Set(threads.map((t) => agentState(t, waiting.has(t.id))));
  return (["waiting", "running", "failed"] as const).find((state) => states.has(state)) ?? "done";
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
  const rows: { thread: Thread; depth: number }[] = [];
  const visited = new Set<string>();
  const stack = roots.map((thread) => ({ thread, depth: 0 })).reverse();
  while (stack.length) {
    const { thread, depth } = stack.pop()!;
    if (visited.has(thread.id)) continue;
    visited.add(thread.id);
    const next = children.get(thread.id) ?? [];
    rows.push({ thread, depth });
    for (let i = next.length - 1; i >= 0; i--) stack.push({ thread: next[i]!, depth: depth + 1 });
  }
  return rows;
}

/** A thread and the ones it started, at any depth, among `threads`. */
export function familyOf(threads: Thread[], root: Thread): Thread[] {
  return walkFamilies([root], childrenOf(threads)).map((row) => row.thread);
}

/** The threads above a sub-agent, the closest first. */
export function ancestorsOf(threads: readonly Thread[], id: string): string[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const above: string[] = [];
  const seen = new Set([id]);
  for (let at = byId.get(id)?.parentThreadId; at && byId.has(at) && !seen.has(at); at = byId.get(at)!.parentThreadId) {
    seen.add(at);
    above.push(at);
  }
  return above;
}

/** The row that stands for a thread: its own, or the closest one above while it is folded away. */
export function standIn(rows: readonly { id: string }[], threads: readonly Thread[], id: string | null): string | null {
  if (!id) return null;
  const visible = new Set(rows.map((row) => row.id));
  if (visible.has(id)) return id;
  return ancestorsOf(threads, id).find((above) => visible.has(above)) ?? id;
}

/** Levels drawn one under the other. Deeper sub-agents line up with the last one. */
export const MAX_LEVEL = 3;

export interface Branch {
  /** Every sub-agent under it, at any depth, and how many of them work. */
  children: number;
  working: number;
  folded: boolean;
  /** The sub-agents folded away with it. */
  inside: Thread[];
  /** For each level it is under, whether the guide line goes on below. */
  guides: boolean[];
}

/** Families as they are on screen: what is under a folded thread is left out. `rows`: each thread followed by the ones it started. */
export function foldTree<T extends { thread: Thread; depth: number }>(rows: readonly T[], folded: ReadonlySet<string>): (T & Branch)[] {
  const end = new Array<number>(rows.length).fill(rows.length);
  const worked = [0];
  const open: number[] = [];
  rows.forEach((row, i) => {
    while (open.length && rows[open.at(-1)!]!.depth >= row.depth) end[open.pop()!] = i;
    open.push(i);
    worked.push(worked[i]! + Number(isAtWork(row.thread)));
  });

  const shown: (T & Branch)[] = [];
  for (let i = 0; i < rows.length; ) {
    const row = rows[i]!;
    const children = end[i]! - i - 1;
    const closed = children > 0 && folded.has(row.thread.id);
    const inside = closed ? rows.slice(i + 1, end[i]).map((x) => x.thread) : [];
    shown.push({ ...row, children, working: worked[end[i]!]! - worked[i + 1]!, folded: closed, inside, guides: [] });
    i = closed ? end[i]! : i + 1;
  }

  // From the last row up: a line goes on when a row of its level comes before the end of the branch.
  const below = new Array<boolean>(MAX_LEVEL + 1).fill(false);
  for (let i = shown.length - 1; i >= 0; i--) {
    const row = shown[i]!;
    const level = Math.min(row.depth, MAX_LEVEL);
    row.guides = below.slice(1, level + 1);
    below.fill(false, level + 1);
    below[level] = true;
  }
  return shown;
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
  const open = threads.filter((t) => !t.archivedAt);
  const rank = new Map(pins.map((id, index) => [id, index]));
  const pinnedEntries: { place: number; group: ThreadGroup }[] = [];
  const recent: ThreadGroup[] = [];
  for (const group of groupThreads(open, comparisons)) {
    if (!group.comparison) {
      let place = Infinity;
      for (const thread of group.threads) {
        const at = rank.get(thread.id);
        if (at !== undefined && at < place) place = at;
      }
      if (place !== Infinity) pinnedEntries.push({ place, group });
      else recent.push(group);
      continue;
    }
    // A comparison stays whole in Recent; a pinned contender (with its own sub-agents) is also listed in Pinned.
    recent.push(group);
    if (!rank.size) continue;
    const byId = new Map(group.threads.map((t) => [t.id, t]));
    const contenders = new Set(group.comparison.threadIds);
    const pinnedContenders = new Map<string, number>();
    for (const thread of group.threads) {
      const at = rank.get(thread.id);
      if (at === undefined) continue;
      let owner = thread;
      const seen = new Set([owner.id]);
      while (!contenders.has(owner.id) && owner.parentThreadId && byId.has(owner.parentThreadId) && !seen.has(owner.parentThreadId)) {
        owner = byId.get(owner.parentThreadId)!;
        seen.add(owner.id);
      }
      const prev = pinnedContenders.get(owner.id);
      if (prev === undefined || at < prev) pinnedContenders.set(owner.id, at);
    }
    if (pinnedContenders.size) {
      const children = childrenOf(group.threads);
      for (const [id, place] of pinnedContenders) {
        const root = byId.get(id)!;
        pinnedEntries.push({ place, group: { key: id, threads: walkFamilies([root], children).map((row) => row.thread) } });
      }
    }
  }
  const pinned = pinnedEntries.sort((a, b) => a.place - b.place).map(({ group }) => group);

  const archived = threads.filter((t) => t.archivedAt).sort((a, b) => b.archivedAt! - a.archivedAt!);
  const put = new Set(archived.map((t) => t.id));
  return {
    pinned,
    recent,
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

export interface ThreadRowData extends Branch {
  key: string;
  thread: Thread;
  /** How far under the thread that started it. */
  depth: number;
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

/** The project heading that holds `id` in grouped mode (the displayed family's or comparison's project). */
export function displayProject(groups: readonly ThreadGroup[], id: string | null | undefined): string | null {
  if (!id) return null;
  for (const group of groups) {
    if (group.key !== id && !group.threads.some((t) => t.id === id)) continue;
    if (group.comparison) return group.comparison.projectId;
    return treeOf(group.threads)[0]?.thread.projectId ?? null;
  }
  return null;
}

/** Project headings participate in the same virtual list as threads, even with many projects. */
export function projectRows(rows: SidebarRow[], folded: ReadonlySet<string>, alsoShow: string[] = [], filtered = false): (ProjectHeading | SidebarRow)[] {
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
    const closed = !filtered && folded.has(projectId);
    return [{ key: `project:${projectId}`, projectId, count, folded: closed }, ...(closed ? [] : rows)];
  });
}

const NONE: ReadonlySet<string> = new Set();

/** Lines of a list: sub-threads under their parent unless it is folded, contenders under their comparison while it is unfolded. */
export function rowsOf(groups: ThreadGroup[], comparisons: Comparison[], unfolded: (group: ThreadGroup) => boolean, folded = NONE): SidebarRow[] {
  const placeOf = new Map(comparisons.flatMap((c) => c.threadIds.map((id, place) => [id, place] as const)));
  return groups.flatMap((group): SidebarRow[] => {
    const { key, comparison, threads } = group;
    const rows = foldTree(treeOf(threads), folded).map((row) => ({
      ...row,
      key: row.thread.id,
      place: placeOf.get(row.thread.id),
      apart: !comparison,
      nested: Boolean(comparison),
    }));
    if (!comparison) return rows;
    const open = unfolded(group);
    return [{ key, comparison, threads, unfolded: open }, ...(open ? rows : [])];
  });
}

/** Sub-threads in the order they were started, so that a tree stays still while its agents work. */
export function treeOf(list: Thread[]): { thread: Thread; depth: number }[] {
  if (list.length === 1) return [{ thread: list[0]!, depth: 0 }];
  const ids = new Set(list.map((t) => t.id));
  const children = childrenOf(list);
  for (const siblings of children.values()) siblings.sort((a, b) => a.createdAt - b.createdAt);
  const roots = list.filter((t) => !t.parentThreadId || !ids.has(t.parentThreadId));
  // A cycle has no root. Keep its rows accessible after the intact families.
  return walkFamilies([...roots, ...list], children);
}

/** What the list knows of a row to draw it and to move around it. */
export interface TreeRow {
  key: string;
  depth?: number;
  children?: number;
  folded?: boolean;
}

export type TreeStep = { focus: string } | { fold: string; on: boolean };

/** What an arrow does on a row of the list, as in any tree: up and down go through the rows, left and right fold them or change level. */
export function treeKey(rows: readonly TreeRow[], key: string, pressed: string): TreeStep | null {
  const at = rows.findIndex((row) => row.key === key);
  if (at < 0) return null;
  const { depth = 0, children = 0, folded } = rows[at]!;
  const focus = (row?: TreeRow) => (row && row.key !== key ? { focus: row.key } : null);
  switch (pressed) {
    case "ArrowDown":
      return focus(rows[at + 1]);
    case "ArrowUp":
      return focus(rows[at - 1]);
    case "Home":
      return focus(rows[0]);
    case "End":
      return focus(rows.at(-1));
    case "ArrowRight":
      if (!children) return null;
      return folded ? { fold: key, on: false } : focus(rows[at + 1]);
    case "ArrowLeft":
      if (children && !folded) return { fold: key, on: true };
      return depth ? focus(rows.slice(0, at).findLast((row) => (row.depth ?? 0) < depth)) : null;
    default:
      return null;
  }
}

export interface RowHeights {
  row: number;
  /** A sub-agent's: its model takes a second line. */
  under: number;
}

/** Top of each row, then the height of the whole list. */
export function rowTops(rows: readonly TreeRow[], { row, under }: RowHeights): number[] {
  const tops = [0];
  for (const { depth } of rows) tops.push(tops.at(-1)! + (depth ? under : row));
  return tops;
}

/** Index of the row at a height of the list, or of the closest one. `tops`: from `rowTops`. */
export function rowAt(tops: readonly number[], y: number): number {
  let low = 0;
  let high = Math.max(0, tops.length - 2);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (tops[middle]! <= y) low = middle;
    else high = middle - 1;
  }
  return low;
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
