/** Folds accents and case: "Café" matches "cafe". */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const fold = (s: string) => plain(s).toLowerCase();

/** Start of a word: after a separator, or a capital after a small letter ("ModelPicker"). */
function isBoundary(text: string, i: number): boolean {
  const before = text[i - 1];
  const here = text[i] ?? "";
  if (before === undefined) return true;
  if (/[\s/_.\-:]/.test(before)) return true;
  return /[a-z]/.test(before) && /[A-Z]/.test(here);
}

/**
 * How well `query` matches `text`, higher is better, null when it does not match.
 * Every query letter must appear in order. A prefix beats a word start, which beats a plain
 * substring, which beats scattered letters; shorter texts win ties.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = fold(query.trim());
  if (!q) return 0;
  const source = plain(text);
  const folded = source.toLowerCase();
  const at = folded.indexOf(q);
  if (at === 0) return 1000 - folded.length;
  if (at > 0) return (isBoundary(source, at) ? 800 : 600) - folded.length;
  let score = 0;
  let from = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    const i = folded.indexOf(ch, from);
    if (i === -1) return null;
    score += i === prev + 1 ? 6 : isBoundary(source, i) ? 4 : 1;
    prev = i;
    from = i + 1;
  }
  return Math.min(score * 10, 500) - folded.length;
}

export interface PaletteItem {
  id: string;
  label: string;
  /** Extra words that also match (project name of a thread, synonyms of an action). */
  keywords?: string;
  /** Kept on top on ties and when the query is empty. */
  boost?: number;
}

/** Items that match the query, best first; an empty query keeps the given order. */
export function rankItems<T extends PaletteItem>(items: T[], query: string, limit = 50): T[] {
  if (!query.trim()) return items.slice(0, limit);
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const main = fuzzyScore(query, item.label);
    const extra = item.keywords ? fuzzyScore(query, item.keywords) : null;
    const best = Math.max(main ?? -Infinity, extra === null ? -Infinity : extra - 200);
    if (best > -Infinity) scored.push({ item, score: best + (item.boost ?? 0), index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.item);
}

/** Next highlighted row for Up and Down, wrapping around; -1 when the list is empty. */
export function moveActive(active: number, count: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (active < 0) return key === "ArrowDown" ? 0 : count - 1;
  return key === "ArrowDown" ? (active + 1) % count : (active - 1 + count) % count;
}
