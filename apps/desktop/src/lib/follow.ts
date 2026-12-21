import { useEffect, useRef } from "react";

/** How close to the bottom counts as "at the bottom" again. */
const FOLLOW_PX = 4;

/**
 * Keeps a scrolling box at its bottom while its content grows. Only the user lets go (wheel, touch,
 * keys, a press in the text); coming back to the bottom follows again. The content is the box's only child.
 */
export function useFollow() {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = box.current!;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, []);

  const release = () => {
    stick.current = false;
  };
  return {
    ref: box,
    onScroll: (e: React.UIEvent<HTMLElement>) => {
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_PX) stick.current = true;
    },
    onWheel: (e: React.WheelEvent) => {
      if (e.deltaY < 0) release();
    },
    onTouchMove: release,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") release();
    },
    onPointerDown: (e: React.PointerEvent) => {
      const target = e.target as Element;
      if (!target.closest("button, a") || target.closest("[aria-expanded], summary")) release();
    },
  };
}
