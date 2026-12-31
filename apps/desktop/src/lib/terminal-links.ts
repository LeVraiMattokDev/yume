import type { IBuffer, IBufferRange } from "@xterm/xterm";
import { fileIn, pathIn } from "./paths.ts";

type Place = { path: string; line: number };
type Link = { text: string; range: IBufferRange; file?: Place };

// Keep quoted paths together and allow a compiler or Python location just outside the closing quote.
const TOKEN = /(?:^|[\s([{])((?:"[^"]+"|'[^']+'|\x60[^\x60]+\x60|[^\s"'\x60<>()\[\]{},;]+)(?::\d+(?::\d+)?|#L\d+|\(\d+,\d+\)|, line \d+)?)/gi;
const LOCATION = /:(\d+)(?::\d+)?$|#L(\d+)$|\((\d+),\d+\)$|, line (\d+)$/i;

/** Match explicit locations without probing the disk for every word the shell prints. */
function fileAt(token: string, cwd: string): Place | undefined {
  const raw = token.replace(/^(["'\x60])(.+)\1(.*)$/, "$2$3");
  const suffix = LOCATION.exec(raw);
  if (!suffix) return;
  const line = Number(suffix.slice(1).find(Boolean));
  if (!Number.isSafeInteger(line) || line < 1) return;
  const name = raw.slice(0, suffix.index);
  if (/^[\w.-]+\.(?:com|org|net|dev|local|localhost|test|internal|io):\d+$/i.test(raw)) return;
  const path = /^file:\/\//i.test(name) ? fileIn(name, cwd)?.path : pathIn(name, cwd);
  // A plain number, time, host or port is not a source location.
  if (!path || path.length > 4096 || (!path.includes("/") && !/\.[a-z][\w-]*$/i.test(path))) return;
  return { path, line };
}

/** Up to a space or a quote. The punctuation that follows is not part of it, nor a parenthesis it did not open. */
const ADDRESS = /https?:\/\/(?:[^\s"'`<>()]|\([^\s"'`<>()]*\))*(?:[^\s"'`<>().,;:!?\]}]|\([^\s"'`<>()]*\))/gi;

/** Rows read above and below: a minified file is one line of thousands of rows. */
const REACH = 40;

/** Web addresses and diagnostics on the logical line crossing this row (counted from 1). */
export function addressesAt(buffer: Pick<IBuffer, "getLine">, row: number, cwd?: string): Link[] {
  let first = row;
  while (first > row - REACH && buffer.getLine(first - 1)?.isWrapped) first--;
  let text = "";
  /** Where each character of the text is: a wide one takes two cells. */
  const cells: { x: number; y: number }[] = [];
  for (let y = first; y < row + REACH; y++) {
    const line = buffer.getLine(y - 1);
    if (!line || (y > first && !line.isWrapped)) break;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)!;
      if (!cell.getWidth()) continue;
      const chars = cell.getChars() || " ";
      text += chars;
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y });
    }
  }
  const hits: { index: number; text: string; file?: Place }[] = Array.from(text.matchAll(ADDRESS), (m) => ({ index: m.index, text: m[0] }));
  if (cwd) {
    // A URL may itself contain a location in parentheses. Keep the character offsets intact.
    const output = hits.length ? text.replace(ADDRESS, (url) => "\0".repeat(url.length)) : text;
    for (const match of output.matchAll(TOKEN)) {
      if (match[1]!.includes("\0")) continue;
      const token = match[1]!.replace(/[.:]$/, "");
      const file = fileAt(token, cwd);
      if (!file) continue;
      const index = match.index + match[0].length - match[1]!.length;
      hits.push({ index, text: token, file });
    }
    hits.sort((a, b) => a.index - b.index);
  }
  return hits.map(({ index, ...link }) => ({
    ...link, range: { start: cells[index]!, end: cells[index + link.text.length - 1]! },
  }));
}
