import type { Messages } from "../i18n/index.ts";

/** A local review note always points to the version the reader was looking at. */
export interface ReviewPlace {
  path: string;
  oldPath?: string;
  commit?: string;
  /** The exact old version the service used, including the merge base of a worktree. */
  beforeCommit?: string;
  /** A worktree's committed changes rather than its pending edits. */
  committed?: boolean;
}

export interface ReviewLines {
  start: number;
  end: number;
  before: boolean;
  excerpt: string;
}

export type ReviewTarget = ReviewPlace & { lines?: ReviewLines };

/** Zero-based positions in the visible code, skipping hunk and rename headers in a patch. */
export interface ReviewCursor {
  anchor: number;
  head: number;
}

export function reviewStep(key: string, cursor: ReviewCursor, count: number, extend: boolean): ReviewCursor | undefined {
  if (!count) return;
  let head = cursor.head;
  switch (key) {
    case "ArrowUp": head--; break;
    case "ArrowDown": head++; break;
    case "PageUp": head -= 10; break;
    case "PageDown": head += 10; break;
    case "Home": head = 0; break;
    case "End": head = count - 1; break;
    default: return;
  }
  head = Math.max(0, Math.min(head, count - 1));
  return { anchor: extend ? cursor.anchor : head, head };
}

/** Return whole source lines in reading order, even when the selection ran upwards. */
export function sourceLines(text: string, first: number, last = first): ReviewLines {
  const start = Math.min(first, last);
  const end = Math.max(first, last);
  return { start, end, before: false, excerpt: text.split("\n").slice(start - 1, end).join("\n") };
}


/** A range ends just before the character at end. A trailing newline belongs to the preceding line. */
export function fileLines(text: string, from: number, end: number): ReviewLines {
  const offset = Math.min(text.length, Math.max(0, from));
  const last = Math.max(offset, Math.min(end, text.length) - 1);
  const a = offset ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
  const b = text.indexOf("\n", last);
  const excerpt = text.slice(a, b < 0 ? text.length : b);
  const start = text.slice(0, a).split("\n").length;
  return { start, end: start + excerpt.split("\n").length - 1, before: false, excerpt };
}

interface ReviewLine {
  old?: number;
  new?: number;
  text: string;
}

/** Pure deletions belong to the old file. A replacement is anchored on the added side. */
export function diffLines(rows: ReviewLine[]): ReviewLines | undefined {
  const before = rows.some((row) => row.old !== undefined && row.new === undefined) && !rows.some((row) => row.old === undefined && row.new !== undefined);
  const side = before ? "old" : "new";
  const lines = rows.filter((row) => row[side] !== undefined);
  if (!lines.length) return;
  return {
    start: lines[0]![side]!,
    end: lines.at(-1)![side]!,
    before,
    excerpt: lines.map((row) => row.text).join("\n"),
  };
}

/** Clip only the two boundary rows. A range can touch a highlighted span without selecting a character. */
export function selectedDiffLines(range: Range, elements: Iterable<HTMLElement>) {
  const lines = [...elements].filter((el) => {
    if (!range.intersectsNode(el)) return false;
    const startsHere = el.contains(range.startContainer);
    const endsHere = el.contains(range.endContainer);
    if (!startsHere && !endsHere) return true;
    const selected = range.cloneRange();
    if (!startsHere) selected.setStart(el, 0);
    if (!endsHere) selected.setEnd(el, el.childNodes.length);
    // A blank line contains a selectable line break and no text.
    return !selected.collapsed && (!el.textContent || selected.toString().length > 0);
  });
  return diffLines(lines.map((el) => ({
    old: el.dataset.old ? Number(el.dataset.old) : undefined,
    new: el.dataset.new ? Number(el.dataset.new) : undefined,
    text: el.textContent,
  })));
}

/** Older services may not identify the base commit. Keep the two kinds of deletion distinct. */
export function reviewVersion(target: ReviewTarget, labels: Pick<Messages["git"], "before" | "beforeCommits" | "beforeChanges" | "inCommits">) {
  if (target.lines?.before) {
    if (target.commit || target.committed === undefined) return labels.before;
    return target.committed ? labels.beforeCommits : labels.beforeChanges;
  }
  return target.committed && !target.commit ? labels.inCommits : "";
}

/** Keep unusual filenames on one line, including embedded backticks and newlines. */
export function reviewLocation({ path, oldPath, lines, commit, beforeCommit }: ReviewTarget): string {
  const file = lines?.before && oldPath ? oldPath : path;
  const name = /[\x00-\x1f`]/.test(file) ? JSON.stringify(file).replaceAll("`", "\\u0060") : file;
  const range = lines ? `:${lines.start}${lines.end !== lines.start ? `-${lines.end}` : ""}` : "";
  // The history view always compares a commit to its first parent.
  const after = commit?.slice(0, 12);
  const ref = lines?.before ? beforeCommit?.slice(0, 12) ?? (after && after + "^1") : after;
  return `${ref ? ref + ":" : ""}${name}${range}`;
}

/** The excerpt is for the reader. Only the location and their own words enter the draft. */
export function appendReview(text: string, target: ReviewTarget, note: string, version: string): string {
  const location = reviewLocation(target);
  const reference = `\`${location}\`${version ? ` (${version})` : ""}`;
  return `${text}${text && !text.endsWith("\n\n") ? text.endsWith("\n") ? "\n" : "\n\n" : ""}${reference} ${note.trim()}`;
}
