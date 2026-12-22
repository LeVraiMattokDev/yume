/*
 * A reply being written stops anywhere: in the middle of a fence, of a bold word, of the address of a link.
 * Read as it is, it would show marks for an instant, then change shape as the rest comes.
 */

/** Where the text goes on after its last block of code; null when it ends inside one. */
function afterFences(text: string): number | null {
  let fence = "";
  let at = 0;
  let after = 0;
  for (const line of text.split("\n")) {
    at += line.length + 1;
    const [, mark, rest] = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!mark) continue;
    if (!fence) fence = mark;
    else if (mark.startsWith(fence) && !rest!.trim()) {
      fence = "";
      after = Math.min(at, text.length);
    }
  }
  return fence ? null : after;
}

/** Without what may become a table, until its second line is complete: it would read as text. */
function withoutHalfTable(block: string): string {
  const lines = block.split("\n");
  const first = lines.findIndex((line) => /^[\s>]*\|/.test(line));
  const half = first >= 0 && lines.length - first <= 2 && /^[\s>|:-]*$/.test(lines[first + 1] ?? "");
  return half ? lines.slice(0, first).join("\n") : block;
}

/** Same length, with the code hidden: marks are plain text in there. */
const maskCode = (text: string) => text.replace(/(`+)(?!`)[^`]+\1(?!`)/g, (code) => "x".repeat(code.length));

/** The text with the name of the link it ends in, instead of the start of its address. */
function withoutHalfLink(text: string): string {
  const marks = maskCode(text);
  const middle = marks.lastIndexOf("](");
  const from = marks.lastIndexOf("[", middle);
  if (middle < 0 || from < 0 || /[)\n]/.test(marks.slice(middle)) || /[\]\n]/.test(marks.slice(from, middle))) return text;
  return text.slice(0, marks[from - 1] === "!" ? from - 1 : from) + text.slice(from + 1, middle);
}

/** Closes the code and the bold that the end of the text leaves open, or drops the mark that has only begun. */
function closeMarks(block: string): string {
  let text = block;
  let marks = maskCode(text);
  let end = "";
  const code = /`+/.exec(marks);
  if (code) {
    if (code.index + code[0].length === text.length) text = text.slice(0, code.index);
    else end = code[0];
    marks = marks.slice(0, code.index) + "x".repeat(text.length - code.index);
  }
  const bold = [...marks.matchAll(/\*\*/g)];
  const { index } = bold.at(-1) ?? { index: 0 };
  // Two stars in the middle of a word are a path ("src/**/*.ts").
  if (bold.length % 2 && /(^|[\s([{"'“«])$/.test(marks.slice(0, index))) {
    if (index + 2 === text.length) text = text.slice(0, index);
    else if (/\S/.test(text[index + 2]!)) end += marks.endsWith("*") ? "*" : "**";
  } else if (/(^|[\s([{"'“«])\*$/.test(marks)) text = text.slice(0, -1);
  return end ? text.trimEnd() + end : text;
}

/** What a reply being written shows so far. */
export function soFar(written: string): string {
  // A fence, until its language is known: it would flash as text, then as code. The same for the one that closes, until it does.
  const text = written.replace(/(^|\n)[ \t>]*(`{1,2}|`{3,}(ui?)?)$/, "$1");
  const after = afterFences(text);
  if (after === null) return afterFences(written) === null ? text : written;
  const start = Math.max(after, text.length - text.split(/\n[ \t]*\n/).at(-1)!.length);
  // The mark of an item alone reads as something else: "1" ends the sentence above, and "-" makes it a title.
  const block = text.slice(start).replace(/(^|\n)[ \t>]*(\d{1,3}[.)]?|[-*+=]+)[ \t]*$/, "");
  return text.slice(0, start) + closeMarks(withoutHalfLink(withoutHalfTable(block)));
}
