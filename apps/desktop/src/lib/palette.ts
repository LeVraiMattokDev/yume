import { fold, fuzzyMatcher } from "@yume/protocol";

/** Only paired quotes around the whole query change how thread names are matched. */
export function searchTerms(query: string) {
  const raw = query.trim();
  const quoted = /^(?:"(.+)"|“(.+)”|„(.+)“|«(.+)»)$/s.exec(raw);
  const phrase = quoted?.slice(1).find(Boolean)?.trim();
  return { term: phrase || raw, exact: Boolean(phrase) };
}

/** Match phrases just like threads.search, including apostrophes copied from prose. */
export const searchText = (text: string) => fold(text).replace(/’/g, "'").replace(/\s+/g, " ").trim();

export function paletteMatcher(query: string) {
  const { exact, term } = searchTerms(query);
  const needle = searchText(term);
  if (term && !needle) return () => null;
  if (!exact) return fuzzyMatcher(term);
  return (label: string) => {
    const text = searchText(label);
    const at = text.indexOf(needle);
    return at < 0 ? null : (at === 0 ? 1000 : 800) - text.length;
  };
}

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
  const match = paletteMatcher(query);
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
