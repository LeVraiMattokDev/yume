import geistMono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url";
import onest from "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2?url";
import onestExt from "@fontsource-variable/onest/files/onest-latin-ext-wght-normal.woff2?url";
import type { Message, QueuedMessage, ToFrame } from "@yume/protocol";

/** Interfaces drawn in a reply: a fenced block named `ui`, shown by `ChatUi`. */

/** Whether a fenced block, as written in the reply, has its closing line. */
export function fenceClosed(source: string): boolean {
  const lines = source.trimEnd().split("\n");
  const fence = /`{3,}|~{3,}/.exec(lines[0]!)?.[0];
  if (!fence || lines.length < 2) return false;
  const end = lines.at(-1)!.replace(/^[\s>]+/, "").trimEnd();
  return end.length >= fence.length && end === fence[0]!.repeat(end.length);
}

/** A reply being written, without the fence that has only begun: it would flash as text, then as code. */
export function withoutHalfFence(text: string): string {
  return text.replace(/(^|\n)[ \t>]*(`{1,2}|`{3,}(ui?)?)$/, "$1");
}

/** What the user sent with the interfaces of a reply. Their page is given nothing else of the conversation. */
export function answersTo(messageId: string, messages: Message[], queue: QueuedMessage[] = []): string[] {
  const sent = messages.filter((m) => m.parts.some((p) => p.kind === "answer" && p.to === messageId));
  return [
    ...sent.flatMap((m) => m.parts.flatMap((p) => (p.kind === "text" ? p.text.trim() : []))),
    ...queue.flatMap((q) => (q.answerTo === messageId ? q.text.trim() : [])),
  ];
}

/** A reply without its interfaces, for places where they cannot be drawn. */
export const withoutUi = (markdown: string) => markdown.replace(/```ui\n[\s\S]*?(```|$)/g, "").trim();

/** The words of an interface, for the search of a thread. */
export function uiText(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const el of body.querySelectorAll("script, style")) el.remove();
  return body.textContent.replace(/\s+/g, " ").trim();
}

let fonts: Promise<ToFrame> | undefined;

/** The app's fonts, which the page has no right to load. "Onest Ext" holds the letters "Onest" lacks. */
export function uiFonts(): Promise<ToFrame> {
  fonts ??= Promise.all(
    Object.entries({ Onest: onest, "Onest Ext": onestExt, "Geist Mono": geistMono }).map(async ([family, url]) => ({ family, data: await (await fetch(url)).arrayBuffer() })),
  ).then((faces) => ({ type: "fonts", faces }));
  return fonts;
}
