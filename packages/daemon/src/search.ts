import { fold, type MessageHit } from "@yume/protocol";
import type { Store } from "./store.ts";

/** Messages read at a time: the daemon serves its other requests between two pages. */
const PAGE = 100;
/** A thread that keeps saying the same word leaves room for the others. */
const HITS_PER_THREAD = 3;
const BEFORE = 40;
const AFTER = 160;
/** Skip whole blocks before mapping the exact boundaries of a Unicode match. */
const BLOCK = 1024;

/**
 * Finds text in the messages of every thread, latest first, ignoring case and accents. The history is
 * read back page by page until `limit` is reached; `cancelled` ends it early.
 */
export async function searchMessages(store: Store, query: string, limit: number, cancelled: () => boolean): Promise<MessageHit[]> {
  const pattern = queryPattern(query);
  if (!pattern) return [];
  const hits: MessageHit[] = [];
  const found = new Map<string, number>();
  let before = Number.MAX_SAFE_INTEGER;
  while (!cancelled()) {
    const page = store.messageTexts(before, PAGE);
    for (const { id, threadId, texts } of page) {
      const inThread = found.get(threadId) ?? 0;
      if (inThread === HITS_PER_THREAD) continue;
      const excerpt = excerptOf(texts, pattern);
      if (!excerpt) continue;
      found.set(threadId, inThread + 1);
      hits.push({ threadId, messageId: id, ...excerpt });
      if (hits.length === limit) return hits;
    }
    if (page.length < PAGE) break;
    before = page.at(-1)!.row;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return hits;
}

/** The query as typed, over folded text: a space also matches a line break, and both apostrophes are the same. */
function queryPattern(query: string): RegExp | null {
  const literal = fold(query).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!literal) return null;
  return new RegExp(literal.replace(/\s+/g, "\\s+").replace(/['’]/g, "['’]"));
}

function excerptOf(texts: string[], pattern: RegExp): Pick<MessageHit, "before" | "match" | "after"> | null {
  for (const text of texts) {
    const m = pattern.exec(fold(text));
    if (!m) continue;
    const [start, end] = sourceRange(text, m.index, m.index + m[0].length);
    let from = Math.max(0, start - BEFORE);
    let to = Math.min(end + AFTER, text.length);
    if (splitsPair(text, from)) from++;
    if (splitsPair(text, to)) to--;
    // Cut between two words, on both sides.
    const head = from > 0 ? "…" + text.slice(from, start).replace(/^\S*\s+/, "") : "\n" + text.slice(0, start);
    const tail = to < text.length ? text.slice(end, to).replace(/\s+\S*$/, "") + "…" : text.slice(end);
    // A link may span the match. Mark its place with a glyph absent from these two short snippets.
    let marker = "\uE000";
    while (head.includes(marker) || tail.includes(marker)) marker = String.fromCharCode(marker.charCodeAt(0) + 1);
    const [before = "", after = ""] = oneLine(head + marker + tail).split(marker);
    return { before: before.trimStart(), match: text.slice(start, end), after };
  }
  return null;
}

/** On one line, without the signs of the Markdown the reader never sees, nor where its links lead. */
const oneLine = (s: string) =>
  s
    .replace(/\n\s*(?:#{1,6}|[-*+>])\s+/g, " ")
    // Not `handlers[name](event)`: a link does not touch the word before it.
    .replace(/(?<!\w)!?\[([^\]\n]*)\]\((?:<[^>\uE000-\uF8FF]*>|[^()\s\uE000-\uF8FF]*)\)/g, "$1")
    .replace(/```\w*|\*\*|`/g, "")
    .replace(/\s+/g, " ");

function splitsPair(text: string, at: number) {
  const unit = text.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff && at > 0;
}

/** Folding a character may remove it or yield several letters. Include its entire original spelling. */
function sourceRange(text: string, start: number, end: number): [number, number] {
  if (!/[^\u0000-\u00ff]/.test(text.slice(0, end + 1))) return [start, end];
  let source = 0;
  let seen = 0;
  while (source + BLOCK < text.length) {
    let next = source + BLOCK;
    if (splitsPair(text, next)) next++;
    const length = fold(text.slice(source, next)).length;
    if (seen + length > start) break;
    seen += length;
    source = next;
  }
  let from = source;
  for (const char of text.slice(source)) {
    const length = fold(char).length;
    // An accent written as its own character stays with the letter before it.
    if (seen >= end && length > 0) break;
    seen += length;
    source += char.length;
    if (seen <= start) from = source;
  }
  return [from, source];
}
