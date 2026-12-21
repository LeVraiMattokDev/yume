import type { RoutineTrigger } from "@yume/protocol";

const MINUTE = 60_000;

/** A run missed by more than this (computer off) is skipped rather than made up for. */
export const LATE_MS = 24 * 60 * MINUTE;

/** Next time a routine runs, strictly after `now`; null when it never will again. Local time of this machine. */
export function nextRun(trigger: RoutineTrigger, now: number): number | null {
  switch (trigger.kind) {
    case "every":
    case "watch":
      return now + trigger.minutes * MINUTE;
    case "once":
      return trigger.at > now ? trigger.at : null;
    case "daily": {
      const [hour, minute] = trigger.time.split(":").map(Number) as [number, number];
      const today = new Date(now);
      // Eight days: today at that time may be past, and the only allowed day may be today.
      for (let i = 0; i <= 7; i++) {
        // Built from its parts, so the hour stays right across a clock change.
        const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, hour, minute);
        if (at.getTime() > now && (!trigger.days || trigger.days.includes(at.getDay()))) return at.getTime();
      }
      return null;
    }
  }
}

export interface PageChange {
  added: string[];
  removed: string[];
}

/** What changed between two readings of a page, by whole lines; null when nothing did. */
export function comparePages(before: string[], after: string[]): PageChange | null {
  const old = new Set(before);
  const now = new Set(after);
  const added = after.filter((l) => !old.has(l));
  const removed = before.filter((l) => !now.has(l));
  return added.length || removed.length ? { added, removed } : null;
}

const MAX_LINES = 40;

export function describeChange({ added, removed }: PageChange): string {
  const block = (title: string, lines: string[]) =>
    lines.length ? [`${title}:`, ...lines.slice(0, MAX_LINES).map((l) => `> ${l}`), ...(lines.length > MAX_LINES ? [`(${lines.length - MAX_LINES} more)`] : [])] : [];
  return [...block("New on the page", added), ...block("Gone from the page", removed)].join("\n");
}
