import { useEffect, useRef, useState } from "react";
import { respondApproval, showNotice } from "../state/store.ts";
import { FOCUS_COMPOSER_EVENT, isTypingTarget } from "./shortcuts.ts";

/** Whether the user sees the end of a card, where its buttons are: a column of Compare or an older message may be out of view. */
function inView(card: Element): boolean {
  const { left, right, bottom } = card.getBoundingClientRect();
  return card.contains(document.elementFromPoint((left + right) / 2, bottom - 4));
}

/** A card is read before it is answered, and a letter that follows another one belongs to a word. */
const READ_MS = 700;
const WORD_MS = 1000;
export const letterAnswers = (now: number, shownAt: number, typedAt: number) => now - shownAt >= READ_MS && now - typedAt >= WORD_MS;

/** The card that Y and N answer: the one with the focus, else the first, unless several agents ask side by side. */
function cardInTurn(): Element | null {
  const focused = document.activeElement?.closest("[data-approval-pending]");
  if (focused) return focused;
  const cards = [...document.querySelectorAll<HTMLElement>("[data-approval-pending]")];
  return cards.every((c) => c.dataset.approvalPending === cards[0]!.dataset.approvalPending) ? (cards[0] ?? null) : null;
}

/** Whether a key press may answer the approval card on screen (Y / N). */
function answersApproval(e: KeyboardEvent, card: HTMLElement): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return false;
  if (cardInTurn() !== card || !inView(card) || document.querySelector('[role="dialog"]')) return false;
  const target = e.target instanceof HTMLElement ? e.target : null;
  // In a field, the message box included, letters are the user's.
  return !target || target === document.body || card.contains(target);
}

const SENT_LETTER_EVENT = "yume:sent-letter";

/** Y or N sent alone from the message box: a card that waits in the thread takes it as its answer. False when none does. */
export function answerCard(threadId: string, text: string): boolean {
  const key = text.trim().toLowerCase();
  if (key !== "y" && key !== "n") return false;
  return !window.dispatchEvent(new CustomEvent(SENT_LETTER_EVENT, { detail: { threadId, key }, cancelable: true }));
}

/**
 * Behavior of an approval card in a conversation: the focus, the Y and N keys, the answer.
 * `ready` is false while the user has something to do before saying yes.
 */
export function useApproval(threadId: string, requestId: string, pending: boolean, ready = true) {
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

  // A new card takes the focus once it is scrolled to, unless the user is in a field or reading another card.
  useEffect(() => {
    if (!pending) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && (isTypingTarget(active) || active.closest("[data-approval-pending]"))) return;
      if (card.current && inView(card.current)) card.current.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);

  useEffect(() => {
    if (!pending) return;
    const shownAt = performance.now();
    let typedAt = -Infinity;
    const answer = (key: string) => void decideRef.current(key === "y" ? "allow" : "deny");
    const onKey = (e: KeyboardEvent) => {
      const el = card.current;
      const key = e.key.toLowerCase();
      const now = performance.now();
      const alone = letterAnswers(now, shownAt, typedAt);
      if (key.length === 1) typedAt = now;
      if (!alone || !el || (key !== "y" && key !== "n") || (key === "y" && !ready) || !answersApproval(e, el)) return;
      e.preventDefault();
      answer(key);
    };
    const onSent = (e: Event) => {
      const { detail } = e as CustomEvent<{ threadId: string; key: string }>;
      if (e.defaultPrevented || detail.threadId !== threadId || performance.now() - shownAt < READ_MS || (detail.key === "y" && !ready)) return;
      e.preventDefault();
      answer(detail.key);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(SENT_LETTER_EVENT, onSent);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(SENT_LETTER_EVENT, onSent);
    };
  }, [threadId, pending, ready]);

  return { card, busy, decide };
}
