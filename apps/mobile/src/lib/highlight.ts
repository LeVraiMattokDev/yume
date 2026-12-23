import { highlight, highlightCode } from "@yume/desktop/src/lib/highlight.ts";

/** What a piece of code is, down to what the palette tells apart. */
export type Tone = "keyword" | "string" | "comment" | "number" | "name" | null;
export interface Span {
  text: string;
  tone: Tone;
}

/** Past this size a phone would stutter: the code stays plain. */
const MAX_CHARS = 20_000;

const TONES: [RegExp, Exclude<Tone, null>][] = [
  [/comment|quote|meta/, "comment"],
  [/string|regexp|addition|symbol|bullet|link/, "string"],
  [/keyword|selector|tag|built_in|type|section/, "keyword"],
  [/number|literal|deletion/, "number"],
  [/title|attr|name|variable|property|params/, "name"],
];
const toneOf = (classes: string): Tone => TONES.find(([re]) => re.test(classes))?.[1] ?? null;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };
const decode = (html: string) => html.replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e]!);

/** The HTML of highlight.js, as spans: its text is escaped and its only tags are `<span class>`. */
export function spansOf(html: string): Span[] {
  const spans: Span[] = [];
  const open: Tone[] = [];
  for (const [, tag, classes, text] of html.matchAll(/(<\/span>|<span class="([^"]*)">)|([^<]+)/g)) {
    if (text !== undefined) {
      const tone = open.findLast((x) => x !== null) ?? null;
      const last = spans.at(-1);
      if (last && last.tone === tone) last.text += decode(text);
      else spans.push({ text: decode(text), tone });
    } else if (tag === "</span>") open.pop();
    else open.push(toneOf(classes ?? ""));
  }
  return spans;
}

const plain = (text: string): Span[] => [{ text, tone: null }];
const colored = (text: string, html: string | null) => (html === null ? plain(text) : spansOf(html));

export const codeSpans = (language: string | undefined, text: string) => (text.length > MAX_CHARS ? plain(text) : colored(text, highlightCode(language, text)));
export const fileSpans = (path: string, text: string) => (text.length > MAX_CHARS ? plain(text) : colored(text, highlight(path, text)));

/** One list of spans per line. */
export function linesOf(spans: Span[]): Span[][] {
  const lines: Span[][] = [[]];
  for (const { text, tone } of spans) {
    text.split("\n").forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines.at(-1)!.push({ text: part, tone });
    });
  }
  return lines;
}
