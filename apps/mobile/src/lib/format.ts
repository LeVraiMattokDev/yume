import { groupThreads } from "@yume/desktop/src/lib/compare.ts";
import { searchTerms, searchText } from "@yume/desktop/src/lib/palette.ts";
import { foldTree, treeOf, withActivity, type ActivityFilter, type Branch } from "@yume/desktop/src/lib/sidebar.ts";
import type { Comparison, MessageHit, Thread } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5m", "3h", then the date. Written by hand: not every engine has `Intl.RelativeTimeFormat`. */
export function ageOf(at: number, now: number, t: Messages): string {
  const ms = Math.max(0, now - at);
  const { age } = t.mobile;
  if (ms < 45_000) return t.time.now;
  if (ms < HOUR) return age.minutes(Math.max(1, Math.round(ms / MINUTE)));
  if (ms < DAY) return age.hours(Math.round(ms / HOUR));
  if (ms < 7 * DAY) return age.days(Math.round(ms / DAY));
  const date = new Date(at);
  return `${date.getDate()}/${date.getMonth() + 1}`;
}

export function bytesOf(n: number, t: Messages): string {
  const { units } = t;
  if (n < 1024) return `${n} ${units.b}`;
  return n < 1024 * 1024 ? `${Math.round(n / 1024)} ${units.kb}` : `${(n / 1024 / 1024).toFixed(1)} ${units.mb}`;
}

/** Match words across labels, or a quoted phrase within one label. */
export function matchesQuery(query: string) {
  const { exact, term } = searchTerms(query);
  const needle = searchText(term);
  const words = needle.split(" ");
  return (...fields: (string | undefined)[]) => {
    if (!needle) return !term;
    if (exact) return fields.some((text) => text && searchText(text).includes(needle));
    const inside = searchText(fields.join(" "));
    return words.every((word) => inside.includes(word));
  };
}

export interface ThreadLine {
  thread: Thread;
  /** Started by the thread above. */
  nested: boolean;
  /** How far under the thread that started it. */
  depth: number;
  pinned?: boolean;
  unread?: boolean;
  hit?: MessageHit;
}

export interface ThreadSection {
  key: "pinned" | "bakus" | "today" | "earlier" | "messages" | "archive" | `project:${string}`;
  projectId?: string;
  lines: ThreadLine[];
}

export type ThreadFilter = ActivityFilter;

interface ThreadListOptions {
  groupByProject?: boolean;
  filter?: ThreadFilter;
  asking?: ReadonlySet<string>;
  pins?: readonly string[];
  unread?: ReadonlySet<string>;
  projects?: ReadonlyMap<string, string>;
  bakus?: ReadonlyMap<string, string>;
  comparisons?: Comparison[];
  hits?: readonly MessageHit[];
}

const NONE = new Set<string>();

/** A filter selects whole families and comparisons, so an agent's activity stays in context. */
export function sectionsOf(threads: Thread[], query: string, now: number, options: ThreadListOptions = {}): ThreadSection[] {
  const { groupByProject, filter = "all", asking = NONE, pins = [], unread = NONE, projects, bakus, comparisons = [], hits = [] } = options;
  const matches = query.trim() ? matchesQuery(query.trim()) : null;
  const excerpts = new Map<string, MessageHit>();
  for (const hit of hits) if (!excerpts.has(hit.threadId)) excerpts.set(hit.threadId, hit);

  function select(family: ThreadLine[], comparison?: string) {
    if (!matches) return "direct";
    let result: "direct" | "message" | undefined;
    for (const line of family) {
      const { thread } = line;
      const bot = thread.bakuId ? bakus?.get(thread.bakuId) : undefined;
      if (matches(thread.title, projects?.get(thread.projectId), thread.worktree?.branch, bot, comparison)) result = "direct";
      else if (excerpts.has(thread.id)) {
        line.hit = excerpts.get(thread.id);
        result ??= "message";
      }
    }
    return result;
  }

  const groups = groupThreads(threads.filter((t) => t.archivedAt === null), comparisons);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const rank = new Map(pins.map((id, index) => [id, index]));
  const pinned: ThreadLine[][] = [];
  const bots: ThreadLine[] = [];
  const today: ThreadLine[] = [];
  const earlier: ThreadLine[] = [];
  const messages: ThreadLine[] = [];
  const grouped = new Map<string, ThreadLine[]>();
  for (const group of withActivity(groups, filter, asking, unread)) {
    // Keep a comparison or family in one place, at the position of its most recent pin.
    let firstPin = Infinity;
    const family = treeOf(group.threads).map(({ thread, depth }) => {
      const place = rank.get(thread.id);
      if (place !== undefined) firstPin = Math.min(firstPin, place);
      return { thread, nested: depth > 0, depth, pinned: place !== undefined, unread: unread.has(thread.id) };
    });
    const match = select(family, group.comparison?.title);
    if (!match) continue;
    const root = family[0]!.thread;
    let lines: ThreadLine[];
    if (root.bakuId) lines = bots;
    else if (firstPin !== Infinity) {
      pinned[firstPin] = family;
      continue;
    } else if (groupByProject) {
      const projectId = group.comparison?.projectId ?? root.projectId;
      lines = grouped.get(projectId) ?? [];
      grouped.set(projectId, lines);
    } else if (matches) lines = match === "message" ? messages : earlier;
    else lines = family.some(({ thread }) => thread.updatedAt >= midnight) ? today : earlier;
    for (const line of family) lines.push(line);
  }
  const archived: ThreadLine[] = [];
  if (filter === "all") {
    const gone = threads.filter((t) => !t.bakuId && t.archivedAt !== null).sort((a, b) => b.archivedAt! - a.archivedAt!);
    const put = new Set(gone.map((t) => t.id));
    const done = comparisons.filter((c) => c.threadIds.every((id) => put.has(id)));
    for (const group of groupThreads(gone, done)) {
      const family = treeOf(group.threads).map(({ thread, depth }) => ({ thread, nested: depth > 0, depth }));
      if (select(family, group.comparison?.title)) archived.push(...family);
    }
  }
  return [
    { key: "pinned" as const, lines: pinned.flat() },
    { key: "bakus" as const, lines: bots },
    ...Array.from(grouped, ([projectId, lines]) => ({ key: `project:${projectId}` as const, projectId, lines })),
    { key: "today" as const, lines: today },
    { key: "earlier" as const, lines: earlier },
    { key: "messages" as const, lines: messages },
    { key: "archive" as const, lines: archived },
  ].filter((s) => s.lines.length);
}

/** A line of the list, with what its guide lines and its fold button show. */
export type FoldedLine = ThreadLine & Branch;

/** Filtering reveals matches without changing which sections and threads the user closed. */
export function listSections(found: ThreadSection[], closed: ReadonlySet<string>, filtered: boolean, folded: ReadonlySet<string> = NONE) {
  return found.map(({ lines, ...section }) => {
    const expanded = filtered || !closed.has(section.key);
    return { ...section, expanded, count: lines.length, data: expanded ? foldTree(lines, filtered ? NONE : folded) : [] };
  });
}
