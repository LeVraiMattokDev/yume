import { useEffect, type RefObject } from "react";
import { endJump, useApp } from "../state/store.ts";
import { findRanges, scrollToRange } from "./find.ts";

/** As long as the `yume-jump` animation. */
const SHOW_MS = 2400;

/** Brings the message picked in the search into view, and tints it for a moment. `onJump` stops following the reply. */
export function useMessageJump(threadId: string, content: RefObject<HTMLElement | null>, onJump: () => void) {
  const jump = useApp((s) => (s.jump?.threadId === threadId ? s.jump : null));
  useEffect(() => {
    if (!jump) return;
    endJump();
    const message = content.current?.querySelector<HTMLElement>(`[data-message="${CSS.escape(jump.messageId)}"]`);
    if (!message) return;
    onJump();
    // The match can be out of sight in the message (a link's address): the message is shown then.
    const [range] = [...message.querySelectorAll("[data-select-root]")].flatMap((text) => findRanges(text, jump.match));
    if (range) scrollToRange(range);
    else message.scrollIntoView({ block: "center" });
    tint(message, range);
  }, [jump, content, onJump]);
}

let clear: (() => void) | undefined;

function tint(message: HTMLElement, range: Range | undefined) {
  clear?.();
  message.dataset.jump = "";
  if (range && "highlights" in CSS) CSS.highlights.set("yume-jump", new Highlight(range));
  const timer = setTimeout(() => clear?.(), SHOW_MS);
  clear = () => {
    clearTimeout(timer);
    delete message.dataset.jump;
    if ("highlights" in CSS) CSS.highlights.delete("yume-jump");
    clear = undefined;
  };
}
