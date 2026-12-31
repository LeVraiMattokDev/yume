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

describe("file locations in terminal output", () => {
  const cwd = "/work/moon";
  const files = (text: string, root = cwd) => addressesAt(terminal(text), 1, root).flatMap((a) => a.file ?? []);

  it("finds file and line numbers in compiler diagnostics and stack traces", () => {
    for (const text of [
      "src/main.ts:7:31: error", "src/main.ts(7,31): error TS123", "at run (/work/moon/src/main.ts:7:31)",
      "src/main.ts#L7", "file:///work/moon/src/main.ts:7:9", "'src/main.ts:7'", "note ./src/main.ts:7.",
    ]) expect(files(text), text).toEqual([{ path: "src/main.ts", line: 7 }]);
  });

  it("keeps literal paths, spaces and quoted Python locations", () => {
    expect(files('  File "/work/moon/a test.py", line 14, in run')).toEqual([{ path: "a test.py", line: 14 }]);
    expect(files('"src/with spaces.ts":5:8')).toEqual([{ path: "src/with spaces.ts", line: 5 }]);
    expect(files('"src/with spaces.ts:5:8"')).toEqual([{ path: "src/with spaces.ts", line: 5 }]);
    expect(files("lib/100%20.ts:12 src/a\\b.ts:1")).toEqual([{ path: "lib/100%20.ts", line: 12 }, { path: "src/a\\b.ts", line: 1 }]);
    expect(files("file:///work/moon/lib/a%20b.ts:12")).toEqual([{ path: "lib/a b.ts", line: 12 }]);
    expect(files("c:\\WORK\\src\\main.cc:23:4", "C:\\work")).toEqual([{ path: "src/main.cc", line: 23 }]);
  });

  it("leaves unrelated output, external files and web addresses alone", () => {
    for (const text of [
      "http://localhost:5173/src/main.ts:9", "https://example.test/a.ts:8:2", "https://example.test/(a.ts:7)", "file:///else/main.ts:7",
      "file://else/src/main.ts:7", "node:internal/errors:491:12", "127.0.0.1:8000", "version 1.0:5", "12:04:05",
      "src/main.ts", "src/main.ts:0", "/work/moon-2/src/main.ts:7", "../other/a.ts:7", "src/../file.ts:8", "example.test:5173",
      "C:\\work\\main.cc:5", "a.ts:999999999999999999999:1", "src/file.ts:9days",
    ]) expect(files(text), text).toEqual([]);
    expect(addressesAt(terminal("x.ts:2 https://example.test/a.ts:8:2"), 1, cwd).map((a) => a.text)).toEqual([
      "x.ts:2", "https://example.test/a.ts:8:2",
    ]);
  });

  it("tracks wide characters and multiple wrapped rows", () => {
    const buffer = terminal("夢 /work/mo", "+on/猫.ts:12", "+:4");
    for (const row of [1, 2, 3]) expect(addressesAt(buffer, row, cwd)).toEqual([{
      text: "/work/moon/猫.ts:12:4", file: { path: "猫.ts", line: 12 },
      range: { start: { x: 4, y: 1 }, end: { x: 2, y: 3 } },
    }]);
  });
});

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
