import { useCallback, useEffect, useRef, useState } from "react";

/** How close to the bottom counts as "at the bottom" again, to follow the reply. */
const FOLLOW_PX = 4;
/** Further than this from the bottom, something is out of sight below. */
const AWAY_PX = 80;

/**
 * Keeps a scrolling box at its bottom while its content grows. Only the user lets go: scrolling up
 * (wheel, keys, scrollbar, touch), clicking in the text or opening a block. Coming back to the
 * bottom follows again. The content is the box's only child.
 */
export function useFollow() {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const [atBottom, setAtBottom] = useState(true);

  /** To the bottom, when following, unless the user is in an interface of a reply: what they open there would leave the view. Notes whether something is out of sight below. */
  const settle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const focused = document.activeElement;
    const inFrame = focused?.tagName === "IFRAME" && el.contains(focused);
    if (stick.current && !inFrame) el.scrollTop = el.scrollHeight;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < AWAY_PX);
  }, []);

  const release = useCallback(() => {
    stick.current = false;
  }, []);

  // Content also grows on its own (code highlighting, images, a block unfolding), and what is
  // around the box may take room from it.
  useEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(settle);
    observer.observe(el);
    // Background requests also change the space below the last message through padding.
    observer.observe(el.firstElementChild!, { box: "border-box" });
    return () => observer.disconnect();
  }, [settle]);

  const box = {
    ref,
    onScroll: (e: React.UIEvent<HTMLElement>) => {
      // Only ever turns following back on: our own scrolling (and "Latest") never stops it.
      const el = e.currentTarget;
      const left = el.scrollHeight - el.scrollTop - el.clientHeight;
      // Over a frame, the wheel scrolls the box without telling it.
      if (el.scrollTop < lastTop.current && el.querySelector("iframe:hover")) release();
      lastTop.current = el.scrollTop;
      if (left <= FOLLOW_PX) stick.current = true;
      setAtBottom(left < AWAY_PX);
    },
    onWheel: (e: React.WheelEvent) => {
      if (e.deltaY < 0) release();
    },
    onTouchMove: release,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") release();
    },
    // Opening a block or selecting text keeps the view where it is; plain buttons (Allow, Copy) do not.
    onPointerDown: (e: React.PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest("button, a") || target.closest("[aria-expanded], summary")) release();
    },
  };
  return { box, stick, atBottom, settle, release };
}
