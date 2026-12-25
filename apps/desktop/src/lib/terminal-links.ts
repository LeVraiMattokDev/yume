import type { IBuffer, IBufferRange } from "@xterm/xterm";

/** Up to a space or a quote. The punctuation that follows is not part of it, nor a parenthesis it did not open. */
const ADDRESS = /https?:\/\/(?:[^\s"'`<>()]|\([^\s"'`<>()]*\))*(?:[^\s"'`<>().,;:!?\]}]|\([^\s"'`<>()]*\))/gi;

/** Rows read above and below: a minified file is one line of thousands of rows. */
const REACH = 40;

/** Web addresses on the line that crosses a row of the terminal (counted from 1): a long one goes on over several rows. */
export function addressesAt(buffer: Pick<IBuffer, "getLine">, row: number): { text: string; range: IBufferRange }[] {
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
  return [...text.matchAll(ADDRESS)].map(({ 0: address, index }) => ({
    text: address,
    range: { start: cells[index]!, end: cells[index + address.length - 1]! },
  }));
}
