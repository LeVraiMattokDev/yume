import { fuzzyMatcher } from "@yume/protocol";

export const fuzzyScore = (query: string, text: string) => fuzzyMatcher(query)(text);

export interface PaletteItem {
  id: string;
  label: string;
  /** Match each project or branch independently, without crossing from one name into the next. */
  keywords?: string | string[];
  /** Kept on top on ties and when the query is empty. */
  boost?: number;
}

/** Items that match the query, best first; an empty query keeps the given order. */
export function rankItems<T extends PaletteItem>(items: T[], query: string, limit = 50): T[] {
  if (!query.trim()) return items.slice(0, limit);
  const match = fuzzyMatcher(query);
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const main = match(item.label);
    let best = main ?? -Infinity;
    if (item.keywords) {
      for (const word of typeof item.keywords === "string" ? [item.keywords] : item.keywords) {
        const score = match(word);
        if (score !== null) best = Math.max(best, score - 200);
      }
    }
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
