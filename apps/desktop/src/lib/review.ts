/** A local review note always points to the version the reader was looking at. */
export interface ReviewPlace {
  path: string;
  oldPath?: string;
  commit?: string;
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

/** Keep unusual filenames on one line, including embedded backticks and newlines. */
export function reviewLocation({ path, oldPath, lines, commit }: ReviewTarget): string {
  const file = lines?.before && oldPath ? oldPath : path;
  const name = /[\x00-\x1f`]/.test(file) ? JSON.stringify(file).replaceAll("`", "\\u0060") : file;
  const range = lines ? `:${lines.start}${lines.end !== lines.start ? `-${lines.end}` : ""}` : "";
  return `${commit ? commit.slice(0, 12) + ":" : ""}${name}${range}`;
}

/** The excerpt is for the reader. Only the location and their own words enter the draft. */
export function appendReview(text: string, target: ReviewTarget, note: string, version: string): string {
  const location = reviewLocation(target);
  const reference = `\`${location}\`${version ? ` (${version})` : ""}`;
  return `${text}${text && !text.endsWith("\n\n") ? text.endsWith("\n") ? "\n" : "\n\n" : ""}${reference} ${note.trim()}`;
}
