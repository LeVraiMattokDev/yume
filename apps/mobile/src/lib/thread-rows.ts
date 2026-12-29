import type { Message } from "@yume/protocol";
import { stoppedReply } from "@yume/desktop/src/lib/streaming.ts";
import { groupParts, type Group } from "@yume/desktop/src/lib/work.ts";

/** One line of the conversation: a long reply is several of them, so that only what is on screen is drawn. */
export interface ThreadRow {
  key: string;
  message: Message;
  /** Null: the message as a whole (the user's), or a reply that failed before it said anything. */
  group: Group | null;
  /** Last of its message. */
  last: boolean;
}

/** A message is replaced when it changes: its rows stay the same until then. */
const known = new WeakMap<Message, ThreadRow[]>();

function rowsOf(message: Message): ThreadRow[] {
  const before = known.get(message);
  if (before) return before;
  let rows: ThreadRow[];
  if (message.role === "user" || (message.state === "error" && !message.parts.length)) rows = [{ key: message.id, message, group: null, last: true }];
  else {
    const groups = groupParts(message.parts, message.state === "streaming");
    rows = groups.map((group, i) => ({ key: `${message.id}:${group.kind === "work" ? group.start : group.index}:${group.kind}`, message, group, last: i === groups.length - 1 }));
  }
  known.set(message, rows);
  return rows;
}

/** The live footer follows the reply even before it has a visible row. */
export function streamingReply(messages: Message[] | undefined) {
  const last = messages?.at(-1);
  return last?.role === "assistant" && last.state === "streaming" ? last : null;
}

/** Latest first, for a list that starts from its end. */
export const threadRows = (messages: Message[]): ThreadRow[] => messages.flatMap(rowsOf).reverse();

/** The words of a message, without what the agent did. */
export const textOf = (message: Message): string =>
  message.parts
    .flatMap((p) => (p.kind === "text" ? (stoppedReply(p.text)?.said ?? p.text).trim() || [] : []))
    .join("\n\n");
