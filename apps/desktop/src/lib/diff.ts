/** Unified diff, parsed for display: numbered lines, hunk ranges, word-level changes. */

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the second "@@": usually the enclosing function. */
  context: string;
}

export interface DiffLine {
  kind: "add" | "del" | "ctx" | "hunk" | "meta";
  text: string;
  old?: number;
  new?: number;
  hunk?: Hunk;
  /** Name the file had before it was renamed. */
  from?: string;
  /** Changed character ranges [start, end) inside `text`, for a line paired with its counterpart. */
  words?: [number, number][];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

/** Whether a file starts at this line: its first lines look like a deletion and an addition. */
const startsFile = (lines: string[], i: number) => lines[i]!.startsWith("--- ") && Boolean(lines[i + 1]?.startsWith("+++ ") && lines[i + 2]?.startsWith("@@"));

/** One diff per file, for agents that change several in one call. */
export function splitFiles(diff: string): string[] {
  const lines = diff.split("\n");
  const starts = lines.flatMap((_, i) => (startsFile(lines, i) ? [i] : []));
  return starts.length < 2 ? [diff] : starts.map((from, i) => lines.slice(from, starts[i + 1]).join("\n"));
}

/** Splits a unified diff into numbered lines (file headers hidden). */
export function parseUnifiedDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  const all = diff.split("\n");
  for (const [i, raw] of all.entries()) {
    if (startsFile(all, i)) inHunk = false;
    if (raw.startsWith("@@")) {
      const m = HUNK.exec(raw);
      const hunk: Hunk = {
        oldStart: Number(m?.[1] ?? 0),
        oldLines: m?.[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m?.[3] ?? 0),
        newLines: m?.[4] === undefined ? 1 : Number(m[4]),
        context: m?.[5]?.trim() ?? "",
      };
      oldNo = hunk.oldStart;
      newNo = hunk.newStart;
      inHunk = true;
      out.push({ kind: "hunk", text: hunk.context, hunk });
    } else if (!inHunk) {
      if (raw.startsWith("rename from ")) out.push({ kind: "meta", text: "", from: raw.slice("rename from ".length) });
      else if (/^(Binary files|GIT binary patch|old mode|new mode)/.test(raw)) out.push({ kind: "meta", text: raw });
    } else if (raw.startsWith("+")) out.push({ kind: "add", text: raw.slice(1), new: newNo++ });
    else if (raw.startsWith("-")) out.push({ kind: "del", text: raw.slice(1), old: oldNo++ });
    else if (raw.startsWith("\\")) out.push({ kind: "meta", text: raw.slice(2) });
    else if (raw.startsWith(" ") || raw === "") {
      if (raw === "" && out.length && out[out.length - 1]?.kind !== "ctx") continue;
      out.push({ kind: "ctx", text: raw.slice(1), old: oldNo++, new: newNo++ });
    } else if (raw.startsWith("diff --git")) inHunk = false;
  }
  // A trailing empty line comes from the end of file, not the content.
  while (out.length && out[out.length - 1]!.kind === "ctx" && out[out.length - 1]!.text === "") out.pop();
  return out;
}

export function diffStats(diff: string) {
  let additions = 0;
  let deletions = 0;
  for (const l of parseUnifiedDiff(diff)) {
    if (l.kind === "add") additions++;
    else if (l.kind === "del") deletions++;
  }
  return { additions, deletions };
}

/** Path named by the diff's own headers ("+++ b/src/app.ts"), for the syntax colors. */
export function diffPath(diff: string): string | null {
  for (const re of [/^\+\+\+ (?:b\/)?(.+)$/m, /^--- (?:a\/)?(.+)$/m]) {
    const path = re.exec(diff)?.[1]?.trim();
    if (path && path !== "/dev/null") return path;
  }
  return null;
}

/** First and last line a hunk covers, on the new side (old side for a pure deletion). */
export function hunkRange(h: Hunk): [number, number] {
  const [start, count] = h.newLines > 0 ? [h.newStart, h.newLines] : [h.oldStart, h.oldLines];
  return [start, start + Math.max(count, 1) - 1];
}

/** Columns of blank at the start of a line, not more than leaves room for its text in a narrow panel. */
export function indentOf(text: string): number {
  let columns = 0;
  for (const char of text) {
    if (char === "\t") columns += 4 - (columns % 4);
    else if (char === " ") columns++;
    else break;
  }
  return Math.min(columns, 12);
}

/**
 * Where to scroll to reach the change after (or before) what is on screen, from the tops of the hunks.
 * Null when the rest is in another file.
 */
export function stepHunk(tops: number[], { scrollTop, clientHeight, scrollHeight }: { scrollTop: number; clientHeight: number; scrollHeight: number }, way: 1 | -1): number | null {
  if (way < 0) return scrollTop <= 0 ? null : (tops.findLast((top) => top < scrollTop - 1) ?? 0);
  const atEnd = scrollTop + clientHeight >= scrollHeight - 1;
  // The first one is on screen from the start, under the old name of a renamed file.
  return atEnd ? null : (tops.slice(1).find((top) => top > scrollTop + 1) ?? null);
}

/* ------------------------------------------------------------------ */
/* Word-level changes                                                  */
/* ------------------------------------------------------------------ */

const TOKEN = /\w+|\s+|[^\w\s]/gu;
const MAX_TOKENS = 400;

function tokens(s: string): string[] {
  return s.match(TOKEN) ?? [];
}

/**
 * Character ranges that differ between two versions of a line, on each side, from a token LCS.
 * Null when the lines share too little for word marks to help (the whole line changed).
 */
export function wordDiff(before: string, after: string): { old: [number, number][]; new: [number, number][] } | null {
  const a = tokens(before);
  const b = tokens(after);
  if (!a.length || !b.length || a.length > MAX_TOKENS || b.length > MAX_TOKENS) return null;
  // LCS table, from the end.
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const keepA = new Array<boolean>(n).fill(false);
  const keepB = new Array<boolean>(m).fill(false);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) {
      keepA[i++] = true;
      keepB[j++] = true;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  const shared = a.reduce((sum, tok, i) => sum + (keepA[i] && tok.trim() ? tok.length : 0), 0);
  const longest = Math.max(before.trim().length, after.trim().length);
  if (!longest || shared / longest < 0.4) return null;
  const changed = { old: ranges(a, keepA), new: ranges(b, keepB) };
  // Blank is not worth a mark next to a changed word. Alone, it is all there is to see.
  const words = { old: changed.old.filter(([s, e]) => before.slice(s, e).trim()), new: changed.new.filter(([s, e]) => after.slice(s, e).trim()) };
  return words.old.length || words.new.length ? words : changed;
}

function ranges(toks: string[], keep: boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let pos = 0;
  toks.forEach((tok, i) => {
    const end = pos + tok.length;
    if (!keep[i]) {
      const last = out[out.length - 1];
      if (last && last[1] === pos) last[1] = end;
      else out.push([pos, end]);
    }
    pos = end;
  });
  return out;
}

/** Pairs each run of deleted lines with the added lines right after it, and marks their changed words. */
export function markWordChanges(lines: DiffLine[]): DiffLine[] {
  const out = lines.map((l) => ({ ...l }));
  for (let i = 0; i < out.length; ) {
    if (out[i]!.kind !== "del") {
      i++;
      continue;
    }
    let d = i;
    while (d < out.length && out[d]!.kind === "del") d++;
    let a = d;
    while (a < out.length && out[a]!.kind === "add") a++;
    const pairs = Math.min(d - i, a - d);
    for (let k = 0; k < pairs; k++) {
      const del = out[i + k]!;
      const add = out[d + k]!;
      const w = wordDiff(del.text, add.text);
      if (w) {
        if (w.old.length) del.words = w.old;
        if (w.new.length) add.words = w.new;
      }
    }
    i = Math.max(a, i + 1);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Highlighted HTML helpers                                            */
/* ------------------------------------------------------------------ */

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

/**
 * Splits highlight.js HTML into one string per line. A span crossing a line break (a block
 * comment, a template string) is closed at the end of the line and reopened on the next.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let line = "";
  const tag = /<\/?span[^>]*>|\n/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(html))) {
    line += html.slice(last, m.index);
    last = tag.lastIndex;
    if (m[0] === "\n") {
      lines.push(line + "</span>".repeat(open.length));
      line = open.join("");
    } else if (m[0].startsWith("</")) {
      open.pop();
      line += m[0];
    } else {
      open.push(m[0]);
      line += m[0];
    }
  }
  lines.push(line + html.slice(last) + "</span>".repeat(open.length));
  return lines;
}

/**
 * Wraps character ranges of an HTML line (text only, entities count as one character) in
 * `<mark>`, closed and reopened around tags so the nesting stays valid.
 */
export function markRanges(html: string, ranges: [number, number][], open = '<mark class="yume-word">', close = "</mark>"): string {
  if (!ranges.length) return html;
  let out = "";
  let pos = 0;
  let marked = false;
  const within = (p: number) => ranges.some(([s, e]) => p >= s && p < e);
  for (let i = 0; i < html.length; ) {
    if (html[i] === "<") {
      const end = html.indexOf(">", i);
      const tagText = html.slice(i, end + 1);
      out += marked ? close + tagText + open : tagText;
      i = end + 1;
      continue;
    }
    let unit = html[i]!;
    if (unit === "&") {
      const semi = html.indexOf(";", i);
      if (semi > i && semi - i <= 10) unit = html.slice(i, semi + 1);
    }
    const want = within(pos);
    if (want && !marked) out += open;
    else if (!want && marked) out += close;
    marked = want;
    out += unit;
    i += unit.length;
    pos++;
  }
  if (marked) out += close;
  // Empty marks left by a close and reopen around adjacent tags.
  return out.split(open + close).join("");
}
