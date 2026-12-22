/*
 * A reply being written stops anywhere: in the middle of a fence, of a bold word, of the address of a link.
 * Read as it is, it would show marks for an instant, then change shape as the rest comes.
 */

/** Whether the text ends inside a block of code. */
function inFence(text: string): boolean {
  let fence = "";
  for (const line of text.split("\n")) {
    const [, mark, rest] = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!mark) continue;
    if (!fence) fence = mark;
    else if (mark.startsWith(fence) && !rest!.trim()) fence = "";
  }
  return fence !== "";
}

/** Without a table of which only the first two lines have begun: until then it reads as text. */
function withoutHalfTable(block: string): string {
  const lines = block.split("\n");
  const first = lines.findIndex((line) => /^[\s>]*\|/.test(line));
  return first >= 0 && lines.length - first <= 2 ? lines.slice(0, first).join("\n") : block;
}

/** Same length, with the code hidden: marks are plain text in there. */
const maskCode = (text: string) => text.replace(/(`+)(?!`)[^`]+\1(?!`)/g, (code) => "x".repeat(code.length));

/** Closes the code, the bold and the link that the end of the text leaves open, or drops what has only begun. */
function closeMarks(block: string): string {
  let text = block;
  let marks = maskCode(text);
  const link = /!?\[([^\]\n]*)\]\([^)\n]*$/.exec(marks);
  if (link) {
    const label = link.index + link[0].indexOf("[") + 1;
    text = text.slice(0, link.index) + text.slice(label, label + link[1]!.length);
    marks = maskCode(text);
  }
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
  // A fence, until its language is known: it would flash as text, then as code.
  const text = written.replace(/(^|\n)[ \t>]*(`{1,2}|`{3,}(ui?)?)$/, "$1");
  if (inFence(text)) return text;
  const block = text.split(/\n[ \t]*\n/).at(-1)!;
  // The mark of an item alone reads as something else: "1" ends the sentence above, and "-" makes it a title.
  const shown = withoutHalfTable(block.replace(/(^|\n)[ \t>]*(\d{1,3}[.)]?|[-*+=]+)[ \t]*$/, ""));
  return text.slice(0, text.length - block.length) + closeMarks(shown);
}
