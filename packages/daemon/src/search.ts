import { fold, type MessageHit } from "@yume/protocol";
import type { Store } from "./store.ts";

/** Messages read at a time: the daemon serves its other requests between two pages. */
const PAGE = 100;
/** A thread that keeps saying the same word leaves room for the others. */
const HITS_PER_THREAD = 3;
const BEFORE = 40;
const AFTER = 160;
/** Around the match, while the signs are taken out: a link can start before it and end after it. */
const EDGE = "\uE000";

/**
 * Finds text in the messages of every thread, latest first, ignoring case and accents. The history is
 * read back page by page until `limit` is reached; `cancelled` ends it early.
 */
export async function searchMessages(store: Store, query: string, limit: number, cancelled: () => boolean): Promise<MessageHit[]> {
  const pattern = queryPattern(query);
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
function queryPattern(query: string): RegExp {
  const literal = fold(query.trim()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(literal.replace(/\s+/g, "\\s+").replace(/['’]/g, "['’]"));
}

function excerptOf(texts: string[], pattern: RegExp): Pick<MessageHit, "before" | "match" | "after"> | null {
  for (const text of texts) {
    const m = pattern.exec(fold(text));
    if (!m) continue;
    const start = sourceOffset(text, m.index);
    const end = sourceOffset(text, m.index + m[0].length);
    const from = Math.max(0, start - BEFORE);
    // Cut between two words, on both sides.
    const head = from > 0 ? "…" + text.slice(from, start).replace(/^\S*\s+/, "") : "\n" + text.slice(0, start);
    const tail = end + AFTER < text.length ? text.slice(end, end + AFTER).replace(/\s+\S*$/, "") + "…" : text.slice(end);
    const match = text.slice(start, end);
    const [before = "", , after = ""] = oneLine(head + EDGE + match + EDGE + tail).split(EDGE);
    return { before: before.trimStart(), match, after };
  }
  return null;
}

/** On one line, without the signs of the Markdown the reader never sees, nor where its links lead. */
const oneLine = (s: string) =>
  s
    .replace(/\n\s*(?:#{1,6}|[-*+>])\s+/g, " ")
    // Not `handlers[name](event)`: a link does not touch the word before it.
    .replace(/(?<!\w)!?\[([^\]\n]*)\]\((?:<[^>\uE000]*>|[^()\s\uE000]*)\)/g, "$1")
    .replace(/```\w*|\*\*|`/g, "")
    .replace(/\s+/g, " ");

/** Where an offset of the folded text falls in the text itself: folding can drop or add characters. */
function sourceOffset(text: string, folded: number): number {
  let source = 0;
  let seen = 0;
  for (const char of text) {
    const length = fold(char).length;
    // An accent written as its own character stays with the letter before it.
    if (seen >= folded && length > 0) break;
    seen += length;
    source += char.length;
  }
  return source;
}
