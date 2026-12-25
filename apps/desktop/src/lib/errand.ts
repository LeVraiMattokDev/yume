import type { Message, QueuedMessage } from "@yume/protocol";
import { quote } from "./composer-input.ts";

/** What a Baku was asked from a composer elsewhere. It stays perched there until the user closes it. */
export interface Errand {
  bakuId: string;
  /** Its turns in the Baku's conversation: more than one when it was asked again before it answered. */
  turnIds: string[];
}

export interface ErrandNow {
  stage: "queued" | "working" | "done" | "failed";
  /** Title of the tool it last used ("Click · Sign in"), while it works. */
  step: string | null;
  /** Its words, once it is done; empty when it was stopped before it had any. */
  answer: string;
}

/** The line the daemon ends a stopped reply with. */
const ENDING = /_(?:Interrupted\.|Steered to a new message\.)_\s*$/;

/** What was said after the last tool: the lines between two tools only tell what comes next. */
function answerOf(message: Message): string {
  const from = message.parts.findLastIndex((p) => p.kind === "tool") + 1;
  return message.parts
    .slice(from)
    .flatMap((p) => (p.kind === "text" ? p.text.replace(ENDING, "").trim() || [] : []))
    .join("\n\n");
}

/** How an errand goes, read from the Baku's conversation. Null: taken out of its queue, or erased with the conversation. */
export function readErrand({ turnIds }: Errand, messages: readonly Message[], queue: readonly QueuedMessage[] = []): ErrandNow | null {
  const replies = messages.filter((m) => m.role === "assistant" && m.turnId !== null && turnIds.includes(m.turnId));
  const last = replies.at(-1);
  if (last?.state === "streaming") return { stage: "working", step: last.parts.findLast((p) => p.kind === "tool")?.title ?? null, answer: "" };
  if (queue.some((m) => turnIds.includes(m.turnId))) return { stage: "queued", step: null, answer: "" };
  if (!last) return null;
  if (last.state === "error") return { stage: "failed", step: null, answer: "" };
  return { stage: "done", step: null, answer: replies.map(answerOf).filter(Boolean).join("\n\n") };
}

export const inProgress = (now: ErrandNow | null) => now?.stage === "queued" || now?.stage === "working";

/** An answer as the user's message quotes it. */
export const quoted = (name: string, answer: string) => `${name}:\n${quote(answer)}\n\n`;
