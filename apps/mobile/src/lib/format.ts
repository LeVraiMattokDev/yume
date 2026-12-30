import type { Thread } from "@yume/protocol";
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

/** Whether every word is somewhere in the text, whatever the accents and the case. */
export function matches(text: string, query: string): boolean {
  const bare = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const inside = bare(text);
  return bare(query).split(/\s+/).every((word) => inside.includes(word));
}

export interface ThreadLine {
  thread: Thread;
  /** Started by the thread above. */
  nested: boolean;
}

export interface ThreadSection {
  key: "bakus" | "today" | "earlier" | "archive";
  lines: ThreadLine[];
}

/**
 * The list of threads: sub-agents under the thread that started them, latest activity first, those
 * of today apart. Baku conversations stay together, including during search.
 */
export function sectionsOf(threads: Thread[], query: string, now: number): ThreadSection[] {
  const bakus = threads.filter((t) => t.bakuId && matches(t.title, query)).map((thread) => ({ thread, nested: false }));
  const shown = threads.filter((t) => !t.bakuId);
  if (query.trim()) {
    const found = shown.filter((t) => matches(t.title, query)).map((thread) => ({ thread, nested: false }));
    return [
      { key: "bakus" as const, lines: bakus },
      { key: "earlier" as const, lines: found.filter((l) => !l.thread.archivedAt) },
      { key: "archive" as const, lines: found.filter((l) => l.thread.archivedAt) },
    ].filter((s) => s.lines.length);
  }
  const active = shown.filter((t) => !t.archivedAt);
  const position = new Map(active.map((t, i) => [t.id, i]));
  const children = new Map<string, Thread[]>();
  for (const thread of active) {
    if (!thread.parentThreadId) continue;
    const siblings = children.get(thread.parentThreadId) ?? [];
    siblings.push(thread);
    children.set(thread.parentThreadId, siblings);
  }
  for (const siblings of children.values()) siblings.sort((a, b) => a.createdAt - b.createdAt);

  // The list arrives latest first. Keep each family at its first member's position.
  const families: ThreadLine[][] = [];
  for (const root of active) {
    if (root.parentThreadId && position.has(root.parentThreadId)) continue;
    let first = position.get(root.id)!;
    const family: ThreadLine[] = [];
    const stack = [root];
    while (stack.length) {
      const thread = stack.pop()!;
      first = Math.min(first, position.get(thread.id)!);
      family.push({ thread, nested: thread !== root });
      const next = children.get(thread.id);
      if (next) for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]!);
    }
    families[first] = family;
  }
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today: ThreadLine[] = [];
  const earlier: ThreadLine[] = [];
  families.forEach((family) => {
    const section = family.some((line) => line.thread.updatedAt >= midnight) ? today : earlier;
    for (const line of family) section.push(line);
  });
  const archived = shown.filter((t) => t.archivedAt).sort((a, b) => b.archivedAt! - a.archivedAt!);
  return [
    { key: "bakus" as const, lines: bakus },
    { key: "today" as const, lines: today },
    { key: "earlier" as const, lines: earlier },
    { key: "archive" as const, lines: archived.map((thread) => ({ thread, nested: false })) },
  ].filter((s) => s.lines.length);
}
