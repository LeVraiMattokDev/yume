import type { Message } from "@yume/protocol";

/** Prompts the user sent in a thread, oldest first, repeats next to each other kept once. */
export function promptsOf(messages: Message[] | undefined): string[] {
  const out: string[] = [];
  for (const m of messages ?? []) {
    if (m.role !== "user") continue;
    const text = m.parts
      .map((p) => (p.kind === "text" ? p.text : ""))
      .join("")
      .trim();
    if (text && out[out.length - 1] !== text) out.push(text);
  }
  return out;
}

/**
 * One step through the history, like a shell: `at` null is the field being typed; Up goes to
 * older prompts, Down to newer ones and past the newest back to the field (null).
 */
export function stepHistory(history: string[], at: number | null, dir: "up" | "down"): number | null {
  if (!history.length) return null;
  if (dir === "up") return at === null ? history.length - 1 : Math.max(0, at - 1);
  if (at === null) return null;
  return at + 1 >= history.length ? null : at + 1;
}
