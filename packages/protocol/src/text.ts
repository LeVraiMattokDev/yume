/** Drops the accents: "Café" gives "Cafe". */
export const stripAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Folds accents and case: "Café" matches "cafe". */
export const fold = (s: string) => stripAccents(s).toLowerCase();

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
export function fuzzyMatcher(query: string): (text: string) => number | null {
  const q = fold(query.trim());
  if (!q) return () => 0;
  return (text) => {
    const source = stripAccents(text);
    const folded = source.toLowerCase();
    const at = folded.indexOf(q);
    if (at === 0) return 1000 - folded.length;
    if (at > 0) return (isBoundary(source, at) ? 800 : 600) - folded.length;
    let score = 0;
    let from = 0;
    for (const ch of q) {
      if (ch === " ") continue;
      const i = folded.indexOf(ch, from);
      if (i === -1) return null;
      score += from > 0 && i === from ? 6 : isBoundary(source, i) ? 4 : 1;
      from = i + ch.length;
    }
    return Math.min(score * 10, 500) - folded.length;
  };
}
