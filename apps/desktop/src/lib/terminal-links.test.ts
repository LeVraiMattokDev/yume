import type { IBuffer } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { addressesAt } from "./terminal-links.ts";

/** Rows of a terminal. One that starts with "+" goes on from the row above; a wide character takes two cells. */
function terminal(...rows: string[]): Pick<IBuffer, "getLine"> {
  const lines = rows.map((row) => {
    const isWrapped = row.startsWith("+");
    const cells = [...(isWrapped ? row.slice(1) : row)].flatMap((char) => (/\p{Script=Han}/u.test(char) ? [[char, 2], ["", 0]] : [[char, 1]]));
    return { isWrapped, length: cells.length, getCell: (x: number) => ({ getChars: () => cells[x]![0], getWidth: () => cells[x]![1] }) };
  });
  return { getLine: (y: number) => lines[y] } as unknown as IBuffer;
}

const found = (row: string) => addressesAt(terminal(row), 1).map((a) => a.text);

describe("addressesAt", () => {
  it("finds the address a dev server prints, and the cells it covers", () => {
    expect(addressesAt(terminal("", "  Local:   http://localhost:5173/  "), 2)).toEqual([
      { text: "http://localhost:5173/", range: { start: { x: 12, y: 2 }, end: { x: 33, y: 2 } } },
    ]);
  });

  it("leaves out what surrounds an address", () => {
    expect(found("Serving on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...")).toEqual(["http://0.0.0.0:8000/"]);
    expect(found('See "https://example.com/a?b=1#c", then https://example.com/d.')).toEqual(["https://example.com/a?b=1#c", "https://example.com/d"]);
    expect(found("https://en.wikipedia.org/wiki/Yume_(film).")).toEqual(["https://en.wikipedia.org/wiki/Yume_(film)"]);
    expect(found("http:// and file:///c:/a.txt")).toEqual([]);
  });

  it("follows an address over the rows it takes, from any of them", () => {
    const rows = terminal("go to https://exa", "+mple.com/a/long", "+/path now", "next");
    const whole = [{ text: "https://example.com/a/long/path", range: { start: { x: 7, y: 1 }, end: { x: 5, y: 3 } } }];
    for (const row of [1, 2, 3]) expect(addressesAt(rows, row), String(row)).toEqual(whole);
    expect(addressesAt(rows, 4)).toEqual([]);
  });

  it("counts two cells for a wide character", () => {
    expect(addressesAt(terminal("夢夢 http://a.b"), 1)[0]!.range).toEqual({ start: { x: 6, y: 1 }, end: { x: 15, y: 1 } });
  });
});
