import { patternOf } from "./find.ts";

/** Match across syntax tokens, but never through a gutter or into the next patch row.
 * Keep offsets instead of a DOM Range per hit: a single letter can occur in every byte. */
export function matchCode<T extends { data: string }>(blocks: Iterable<Iterable<T>>, query: string) {
  const pattern = patternOf(query, "giu");
  const starts: number[] = [];
  const nodes: T[] = [];
  const ends: number[] = [];
  let size = 0;
  if (query) {
    for (const block of blocks) {
      let text = "";
      for (const node of block) {
        if (!node.data) continue;
        text += node.data;
        nodes.push(node);
        ends.push(size + text.length);
      }
      for (const match of text.matchAll(pattern)) starts.push(size + match.index);
      size += text.length;
    }
  }

  // At a token boundary the start belongs to the next token, the end to the previous one.
  function point(offset: number, end: boolean) {
    const character = end ? offset - 1 : offset;
    let left = 0;
    let right = ends.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (ends[mid]! <= character) left = mid + 1;
      else right = mid;
    }
    return { node: nodes[left]!, offset: offset - (ends[left - 1] ?? 0) };
  }

  return {
    count: starts.length,
    at(index: number) {
      const start = starts[index];
      if (start === undefined) return null;
      return { from: point(start, false), to: point(start + query.length, true) };
    },
  };
}

/** Matches are in document order. Only measure a handful, even for a long file. */
export function firstInView(count: number, above: (index: number) => boolean): number {
  let left = 0;
  let right = count;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (above(mid)) left = mid + 1;
    else right = mid;
  }
  return Math.min(left, count - 1);
}
