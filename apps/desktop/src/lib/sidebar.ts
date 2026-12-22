/** Adds the id when missing, removes it when present; `on` forces one way. New ids go first. */
export function toggleId(list: readonly string[], id: string, on?: boolean): string[] {
  const has = list.includes(id);
  const want = on ?? !has;
  if (want === has) return [...list];
  return want ? [id, ...list] : list.filter((x) => x !== id);
}

/**
 * Splits threads into the pinned section (in pin order, newest pin first) and the rest (order kept).
 * Pins of threads that no longer exist are ignored; archived threads stay where they are. A
 * contender is in both: its comparison stays whole.
 */
export function splitPinned<T extends { id: string; archivedAt: number | null }>(
  threads: readonly T[],
  pinned: readonly string[],
  isContender: (id: string) => boolean = () => false,
): { pinned: T[]; rest: T[] } {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const top = pinned.map((id) => byId.get(id)).filter((t): t is T => Boolean(t && !t.archivedAt));
  const on = new Set(top.map((t) => t.id));
  return { pinned: top, rest: threads.filter((t) => !on.has(t.id) || isContender(t.id)) };
}

/** Pins kept only for threads that still exist (the saved list does not grow forever). */
export function prunePins(pinned: readonly string[], ids: Iterable<string>): string[] {
  const known = new Set(ids);
  return pinned.filter((id) => known.has(id));
}
