import { useEffect, useRef, useState } from "react";
import { respondApproval, showNotice } from "../state/store.ts";
import { FOCUS_COMPOSER_EVENT, isTypingTarget } from "./shortcuts.ts";

/** Whether a key press may answer the approval card on screen (Y / N). */
function answersApproval(e: KeyboardEvent, card: HTMLElement): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return false;
  // Several cards can wait side by side: the one with the focus answers, else the first.
  const focused = document.activeElement?.closest("[data-approval-pending]");
  if ((focused ?? document.querySelector("[data-approval-pending]")) !== card) return false;
  if (document.querySelector('[role="dialog"]')) return false;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (!target || target === document.body || card.contains(target)) return true;
  // The message box, while empty: typing a reply that starts with "y" never answers.
  return target instanceof HTMLTextAreaElement && target.value === "" && !target.closest(".xterm");
}

/** Behavior of an approval card in a conversation: the focus, the Y and N keys, the answer. */
export function useApproval(threadId: string, requestId: string, pending: boolean) {
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLDivElement>(null);

  const decide = async (decision: "allow" | "deny", remember = false) => {
    if (busy) return;
    // The buttons go away with the answer: the focus goes back to the message box.
    const hadFocus = card.current?.contains(document.activeElement) ?? false;
    setBusy(true);
    try {
      await respondApproval(threadId, requestId, decision, remember);
    } catch (err) {
      return showNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
    if (hadFocus) window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
  };
  const decideRef = useRef(decide);
  decideRef.current = decide;

  // A new card takes the focus, unless the user is typing something or reading another card.
  useEffect(() => {
    if (!pending) return;
    const active = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (active && ((isTypingTarget(active) && active.value) || active.closest("[data-approval-pending]"))) return;
    card.current?.focus({ preventScroll: true });
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      const el = card.current;
      const key = e.key.toLowerCase();
      if (!el || (key !== "y" && key !== "n") || !answersApproval(e, el)) return;
      e.preventDefault();
      void decideRef.current(key === "y" ? "allow" : "deny");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending]);

  return { card, busy, decide };
}
