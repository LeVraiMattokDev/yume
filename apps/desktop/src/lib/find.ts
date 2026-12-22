/** Find in thread: where a query occurs in a text, and the matching DOM ranges of a subtree. */

/** Start offsets of every occurrence of `query` in `text`, ignoring case; none for an empty query. */
export function matchOffsets(text: string, query: string): number[] {
  if (!query) return [];
  // Not on a lowercase copy: some letters get longer there, and every offset after them would be wrong.
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "giu");
  return [...text.matchAll(pattern)].map((m) => m.index);
}

/** Next index in a list of `count` matches, wrapping both ways; -1 when there are none. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** DOM ranges of every occurrence inside `root` (one text node at a time; buttons and SVG skipped). */
export function findRanges(root: Node, query: string): Range[] {
  if (!query) return [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest("button, svg, [data-find-skip]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const ranges: Range[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    for (const start of matchOffsets(text, query)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + query.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Brings a match to the middle of the view. Its element can be a whole message, much taller than the view: only the match counts. */
export function scrollToRange(range: Range, behavior?: ScrollBehavior) {
  const el = range.startContainer.parentElement!;
  const box = el.getBoundingClientRect();
  const match = range.getBoundingClientRect();
  el.style.scrollMarginBlock = `${box.top - match.top}px ${match.bottom - box.bottom}px`;
  el.scrollIntoView({ block: "center", behavior });
  el.style.scrollMarginBlock = "";
}
