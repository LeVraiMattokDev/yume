type Timing = { turnId: string | null; type: string; id: string | null; at: number };

/** Union of completed waits per turn. Parallel tools and approvals can overlap.
 * Ignore unmatched events instead of treating the rest of the turn as idle. */
export function waitDurations(events: Timing[]) {
  const open = new Map<string, number>();
  const totals = new Map<string, number>();
  const intervals: { turn: string; start: number; end: number }[] = [];
  for (const { turnId, type, id, at } of events) {
    if (!turnId || !id) continue;
    const key = JSON.stringify([turnId, type.startsWith("tool."), id]);
    const start = open.get(key);
    if (type === "tool.start" || type === "approval.requested") {
      if (start == null) open.set(key, at);
    } else if (start != null) {
      open.delete(key);
      if (at > start) intervals.push({ turn: turnId, start, end: at });
    }
  }
  const ends = new Map<string, number>();
  for (const { turn, start, end } of intervals.sort((a, b) => a.start - b.start)) {
    const from = Math.max(start, ends.get(turn) ?? start);
    if (end <= from) continue;
    totals.set(turn, (totals.get(turn) ?? 0) + end - from);
    ends.set(turn, end);
  }
  return totals;
}
