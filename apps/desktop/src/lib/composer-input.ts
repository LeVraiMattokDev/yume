import { fold } from "@yume/protocol";

/**
 * What the composer's caret is in: a "/" command at the start of the field, or an "@" file
 * mention anywhere. Pure functions, so the menus stay simple to test.
 */

/** The command typed so far ("mo" for "/mo"), when the field is a single "/word" up to the caret. */
export function slashQuery(text: string, caret: number): string | null {
  if (!text.startsWith("/")) return null;
  const head = text.slice(1, caret);
  if (caret < 1 || /\s/.test(head)) return null;
  return head;
}

export interface Mention {
  /** Index of the "@". */
  start: number;
  /** Text after the "@" up to the caret: "src/comp". */
  query: string;
  /** Inside a quoted path, where spaces and other "@" signs belong to the name. */
  quoted?: true;
}

/** The next unescaped closing quote on this line. */
function closingQuote(text: string, from: number): number {
  for (let i = from; i < text.length && text[i] !== "\n"; i++) {
    if (text[i] === '"') return i;
    if (text[i] === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) i++;
  }
  return -1;
}

/** A mention starts at a word boundary. Later "@" signs can be part of the path. */
export function mentionQuery(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const marker = /(?:^|\s)@/g;
  marker.lastIndex = Math.max(0, before.lastIndexOf("\n"));
  while (marker.exec(before)) {
    const start = marker.lastIndex - 1;
    // At the opening quote itself the old path still has to be replaced in full.
    if (text[start + 1] !== '"') {
      const query = before.slice(start + 1);
      if (!/\s/.test(query)) return { start, query };
      continue;
    }
    const end = closingQuote(before, start + 2);
    if (end < 0) {
      // Picked names escape quotes and literal backslashes. A single typed backslash
      // still separates folders when entering a Windows path.
      const query = before.slice(start + 2).replace(/\\(["\\])?/g, (_, escaped?: string) => escaped ?? "/");
      return { start, query, quoted: true };
    }
    marker.lastIndex = end + 1;
  }
  return null;
}

/** Folder to list and the name typed in it: "src/comp" gives "src" and "comp". */
export function splitMention(query: string, quoted = false): { dir: string; partial: string } {
  const clean = quoted ? query : query.replace(/\\/g, "/");
  const slash = clean.lastIndexOf("/");
  if (slash === -1) return { dir: "", partial: clean };
  return { dir: clean.slice(0, slash), partial: clean.slice(slash + 1) };
}

/** Entries matching a partial name: names starting with it first, then names containing it. Hidden files only when asked. */
export function matchEntries<T extends { name: string }>(entries: T[], partial: string, limit = 40): T[] {
  const q = partial.toLowerCase();
  const visible = q.startsWith(".") ? entries : entries.filter((e) => !e.name.startsWith("."));
  const starts = visible.filter((e) => e.name.toLowerCase().startsWith(q));
  const contains = q ? visible.filter((e) => !e.name.toLowerCase().startsWith(q) && e.name.toLowerCase().includes(q)) : [];
  return [...starts, ...contains].slice(0, limit);
}

/**
 * Puts a chosen path in place of the "@query" at the caret. A folder keeps the mention open
 * ("@src/") so the next level can be picked; a file ends it with a space.
 */
export function insertMention(text: string, mention: Mention, caret: number, path: string, dir: boolean): { text: string; caret: number } {
  // A file picked at the start stays a file even if a Baku with its name loads later.
  const quoted = mention.quoted || (!dir && mention.start === 0) || /[\s"\\]/.test(path);
  const name = path + (dir ? "/" : "");
  const insert = "@" + (quoted ? JSON.stringify(name) : name) + (dir ? "" : " ");
  const end = mention.quoted ? closingQuote(text, mention.start + 2) : -1;
  const after = end < 0 ? text.slice(caret).replace(/^\S*/, "") : text.slice(end + 1);
  const next = text.slice(0, mention.start) + insert + (dir ? after : after.replace(/^ /, ""));
  // Keep the closing quote after the caret so typing a filename cannot consume the next words.
  return { text: next, caret: mention.start + insert.length - (dir && quoted ? 1 : 0) };
}

/**
 * Who a message is for when it starts with "@Momo", and what it asks them. The longest name wins ("Momo 2"),
 * and a file is never mistaken for a name ("@momo.ts", "@momo/").
 */
export function recipientOf<T extends { name: string }>(text: string, bakus: readonly T[]): { baku: T; rest: string } | null {
  if (!text.startsWith("@") || text.startsWith('@"')) return null;
  // A chosen name can itself begin with a quote. Escape that first character only.
  text = text.replace(/^@\\(?=["\\])/, "@");
  const called = bakus.filter(({ name }) => fold(text.slice(1, name.length + 1)) === fold(name) && /^(?:[\s,:]|$)/.test(text.slice(name.length + 1)));
  const baku = called.sort((a, b) => b.name.length - a.name.length)[0];
  return baku ? { baku, rest: text.slice(baku.name.length + 1).replace(/^[\s,:]+/, "").trimEnd() } : null;
}

/** Puts a name in place of the "@query" at the start of the field. */
export function insertRecipient(text: string, caret: number, name: string): { text: string; caret: number } {
  name = name.replace(/^["\\]/, "\\$&");
  const start = `@${name} `;
  return { text: start + text.slice(caret).replace(/^\S*\s*/, ""), caret: start.length };
}

/** What follows the "/" up to the caret, spaces included: a saved prompt can have a name of several words. */
export function promptQuery(text: string, caret: number): string | null {
  if (!text.startsWith("/") || caret < 1) return null;
  const head = text.slice(1, caret);
  return head.includes("\n") ? null : head;
}

/** Saved prompts whose name starts with the query, then those that contain it. After a space, only a name being typed in full counts. */
export function matchPrompts<T extends { name: string }>(prompts: T[], query: string): T[] {
  const q = fold(query);
  const starts = prompts.filter((p) => fold(p.name).startsWith(q));
  if (/\s/.test(q)) return starts;
  return [...starts, ...prompts.filter((p) => !starts.includes(p) && fold(p.name).includes(q))];
}

/** Puts a saved prompt in place of the "/query" at the start of the field; what follows the caret stays. */
export function insertPrompt(text: string, caret: number, prompt: string): { text: string; caret: number } {
  const after = text.slice(caret);
  const touching = after !== "" && !/^\s/.test(after) && !/\s$/.test(prompt);
  return { text: prompt + (touching ? " " : "") + after, caret: prompt.length };
}

/** Words of a conversation as the user's message quotes them. */
export const quote = (words: string) => words.replace(/\r\n?/g, "\n").replace(/^/gm, "> ").replace(/^> $/gm, ">");

/** Keep the draft and the indentation of the selected code, leaving room below for an answer. */
export function appendQuote(draft: string, selected: string) {
  const words = selected.trimEnd().replace(/^(?:[ \t]*\r?\n)+/, "");
  if (!words) return draft;
  const gap = !draft || draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n";
  return `${draft}${gap}${quote(words)}\n\n`;
}

export interface SlashCommand {
  id: string;
  /** What is typed after "/". */
  name: string;
  hint: string;
}

/** The command of that name first, then those starting with the query, then those that contain it. */
export function matchCommands<T extends SlashCommand>(commands: T[], query: string): T[] {
  const q = query.toLowerCase();
  const starts = commands.filter((c) => c.name.startsWith(q)).sort((a, b) => Number(b.name === q) - Number(a.name === q));
  return [...starts, ...commands.filter((c) => !c.name.startsWith(q) && c.name.includes(q))];
}
