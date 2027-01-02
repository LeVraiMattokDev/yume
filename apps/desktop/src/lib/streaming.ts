import type { Message } from "@yume/protocol";

/*
 * A reply being written stops anywhere: in the middle of a fence, of a bold word, of the address of a link.
 * Read as it is, it would show marks for an instant, then change shape as the rest comes.
 */

/** Where the text goes on after its last block of code, and the line that would close the one it ends in. */
function fences(text: string): { after: number; closing?: string } {
  let open: { mark: string; depth: number; closing: string } | null = null;
  let at = 0;
  let after = 0;
  for (const line of text.split("\n")) {
    const [, start, item, mark, rest] = /^([\s>]*)([-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})?([^]*)$/.exec(line)!;
    const depth = start!.split(">").length;
    // A quote that ends takes its code with it.
    if (open && depth < open.depth) {
      open = null;
      after = at;
    }
    at += line.length + 1;
    if (!mark) continue;
    if (!open) open = { mark, depth, closing: start! + " ".repeat(item?.length ?? 0) + mark };
    else if (!item && depth === open.depth && mark.startsWith(open.mark) && !rest!.trim()) {
      open = null;
      after = Math.min(at, text.length);
    }
  }
  return { after, closing: open?.closing };
}

/** Without what may become a table, until its second line is complete: it would read as text. */
function withoutHalfTable(block: string): string {
  const lines = block.split("\n");
  const first = lines.findIndex((line) => /^[\s>]*\|/.test(line));
  const half = first >= 0 && lines.length - first <= 2 && /^[\s>|:-]*$/.test(lines[first + 1] ?? "");
  return half ? lines.slice(0, first).join("\n") : block;
}

/** Same length, with the code hidden: marks are plain text in there. Code ends with as many marks as it starts with. */
const maskCode = (text: string) => text.replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, (code) => "x".repeat(code.length));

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
export function soFar(reply: string): string {
  const written = reply.replaceAll("\r", "");
  // A fence, until its language is known: it would flash as text, then as code. The same for the one that closes, until it does.
  const text = written.replace(/(^|\n)[ \t>]*(`{1,2}|`{3,}(ui?)?)$/, "$1");
  const { after, closing } = fences(text);
  if (closing) return fences(written).closing ? text : written;
  const start = Math.max(after, text.length - text.split(/\n[ \t]*\n/).at(-1)!.length);
  // The mark of an item alone reads as something else: "1" ends the sentence above, and "-" makes it a title.
  const block = text.slice(start).replace(/(^|\n)[ \t>]*(\d{1,3}[.)]?|[-*+=]+)[ \t]*$/, "");
  return text.slice(0, start) + closeMarks(withoutHalfLink(withoutHalfTable(block)));
}

/** The line the daemon ends a reply with when it was stopped. */
const ENDING = /(?:^|\n\n)_(Interrupted\.|Steered to a new message\.|The agent refused to continue\.|Turn stopped: agent limit reached\.)_$/;

/** What a stopped reply had said, its last block of code closed too, and why it ends there ("Interrupted."). */
export function stoppedReply(text: string): { said: string; ending: string } | null {
  const end = ENDING.exec(text);
  if (!end) return null;
  const said = soFar(text.slice(0, end.index));
  const { closing } = fences(said);
  return { said: closing ? `${said.trimEnd()}\n${closing}` : said, ending: end[1]! };
}

/** Never replace a partial reply, tool result or quoted user text with a notice. */
export function steeringNotice(message: Pick<Message, "role" | "parts" | "state">): string | null {
  if (message.role !== "assistant" || message.state !== "complete" || message.parts.length !== 1) return null;
  const part = message.parts[0]!;
  const ending = "Steered to a new message.";
  return part.kind === "text" && part.text.trim() === `_${ending}_` ? ending : null;
}
