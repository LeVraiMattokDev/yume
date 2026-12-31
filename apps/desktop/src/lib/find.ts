/** Find in thread: where a query occurs in a text, and the matching DOM ranges of a subtree. */

/** Up to this far from the view, a conversation is drawn and the way to a match can be shown. */
export const NEAR_PX = 4000;

export const patternOf = (query: string, flags: string) => new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), flags);

/** Start offsets of every occurrence of `query` in `text`, ignoring case; none for an empty query. */
export function matchOffsets(text: string, query: string): number[] {
  if (!query) return [];
  // Not on a lowercase copy: some letters get longer there, and every offset after them would be wrong.
  return [...text.matchAll(patternOf(query, "giu"))].map((m) => m.index);
}

/** Whether what this Markdown draws may hold the query: all its words are there, whatever the marks between them. */
export const mayHold = (markdown: string, query: string) => query.split(/\s+/).every((word) => word && patternOf(word, "iu").test(markdown));

/** Next index in a list of `count` matches, wrapping both ways; -1 when there are none. */
export function stepMatch(current: number, count: number, step: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** DOM ranges of every occurrence inside `root` (one text node at a time; buttons and SVG skipped). */
export function findRanges(root: Node, query: string): Range[] {
  if (!query) return [];
  const pattern = patternOf(query, "iu");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const ranges: Range[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    // Most hold nothing: what is around them is only looked at for the others.
    if (!pattern.test(text) || node.parentElement?.closest("button, svg, [data-find-skip]")) continue;
    for (const start of matchOffsets(text, query)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + query.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** In pixels, 0 when some of it is in sight. */
export function distanceToView(of: Element | Range): number {
  const { top, bottom } = of.getBoundingClientRect();
  return Math.max(-bottom, top - innerHeight, 0);
}

/** Index of the match the reader is the closest to, -1 when there are none. */
export function closestMatch(ranges: Range[]): number {
  let [closest, least] = [-1, Infinity];
  ranges.forEach((range, i) => {
    const distance = distanceToView(range);
    if (distance < least) [closest, least] = [i, distance];
  });
  return closest;
}

/** Brings a match to the middle of the view. Its element can be a whole message, much taller than the view: only the match counts. */
export function scrollToRange(range: Range, behavior?: ScrollBehavior) {
  const el = range.startContainer.parentElement!;
  const box = el.getBoundingClientRect();
  const match = range.getBoundingClientRect();
  // Past what a long message shows: it opens first.
  if (el.matches("[data-folded]") && match.bottom > box.bottom) {
    el.parentElement!.querySelector<HTMLElement>("[aria-expanded=false]")!.click();
    requestAnimationFrame(() => scrollToRange(range, behavior));
    return;
  }
  el.style.scrollMarginBlock = `${box.top - match.top}px ${match.bottom - box.bottom}px`;
  // The way to a match far away would only flash by.
  el.scrollIntoView({ block: "center", behavior: distanceToView(range) > NEAR_PX ? "instant" : behavior });
  el.style.scrollMarginBlock = "";
}
