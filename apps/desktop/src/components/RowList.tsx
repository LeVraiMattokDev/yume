import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cx } from "@yume/ui";
import { usePhone } from "../lib/phone.ts";
import { prefersReducedMotion } from "../lib/presence.ts";

/** Height of a row with the gap under it, in pixels. Every row has the same: their places need no measure. Taller under a finger. */
export const useRowHeight = () => usePhone() ? 44 : 33;

/** Rows drawn past each edge of the view, and by how many the drawn part moves. */
const MARGIN = 12;
const STEP = 8;

const GLIDE: KeyframeAnimationOptions = { duration: 260, easing: "cubic-bezier(0.22, 0.8, 0.24, 1)" };
const GONE: KeyframeAnimationOptions = { duration: 140, easing: "ease-out", fill: "forwards" };

/** The box the list scrolls in, marked by whoever holds the list. */
const boxOf = (list: RefObject<HTMLElement | null>) => list.current!.closest<HTMLElement>("[data-scroll-box]")!;

/** The rows in view, by index. */
function useWindow(list: RefObject<HTMLUListElement | null>, count: number, rowHeight: number) {
  const [range, setRange] = useState({ from: 0, to: 40 });
  const read = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const box = boxOf(list);
    if (!box) return;
    const top = box.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const from = Math.max(0, Math.floor((top / rowHeight - MARGIN) / STEP) * STEP);
    const to = Math.ceil(((top + box.clientHeight) / rowHeight + MARGIN) / STEP) * STEP;
    setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
  }, [list, rowHeight]);
  useLayoutEffect(read, [read, count]);
  // A layout effect too: it stops watching before the list is gone, not a moment after.
  useLayoutEffect(() => {
    const box = boxOf(list);
    const observer = new ResizeObserver(read);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    box.addEventListener("scroll", read, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", read);
    };
  }, [list, read]);
  return range;
}

/**
 * The rows of the sidebar. Only those in view are drawn, so a list of thousands stays fast; when the
 * order changes each one glides to its new place, a new one fades in and one that leaves fades out.
 */
export function RowList<T extends { key: string }>({
  rows,
  current,
  label,
  className,
  children,
}: {
  rows: T[];
  /** Row of what is on screen, brought into view when it changes. */
  current?: string;
  label: string;
  className?: string;
  children: (row: T) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const rowHeight = useRowHeight();
  const { from, to } = useWindow(list, rows.length, rowHeight);
  const last = useRef({ places: new Map<string, number>(), drawn: new Map<string, HTMLElement>() });
  /** Row that holds the keyboard focus. */
  const focused = useRef<string | null>(null);

  useLayoutEffect(() => {
    const before = last.current;
    const places = new Map(rows.map((row, i) => [row.key, i]));
    const drawn = new Map([...list.current!.querySelectorAll<HTMLElement>(":scope > [data-row]")].map((el) => [el.dataset.row!, el]));
    last.current = { places, drawn };
    // The first rows of a list were there before it was.
    if (!before.places.size) return;

    if (!prefersReducedMotion()) {
      for (const [key, el] of drawn) {
        const was = before.places.get(key);
        if (was === undefined) {
          el.animate([{ opacity: 0, transform: "translateY(7px)" }, {}], GLIDE);
        } else if (was !== places.get(key)) {
          // A row glides from at most ten places away.
          const by = Math.max(-10, Math.min(10, was - places.get(key)!)) * rowHeight;
          // Added to a glide still under way, which goes on from where it is.
          el.animate([{ transform: `translateY(${by}px)` }, { transform: "translateY(0)" }], { ...GLIDE, composite: "add" });
        }
      }
      for (const [key, el] of before.drawn) {
        if (places.has(key)) continue;
        el.removeAttribute("data-row");
        el.inert = true;
        list.current!.append(el);
        el.animate([{}, { opacity: 0 }], GONE).onfinish = () => el.remove();
      }
    }

    // The focus went away with its row: on to the one that took its place.
    if (focused.current && !places.has(focused.current) && document.activeElement === document.body) {
      const next = rows[Math.min(before.places.get(focused.current)!, rows.length - 1)];
      focused.current = null;
      if (next) drawn.get(next.key)?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [rows, from, to, rowHeight]);

  const at = rows.findIndex((row) => row.key === current);
  useEffect(() => {
    if (at < 0) return;
    const box = boxOf(list);
    const top = list.current!.getBoundingClientRect().top - box.getBoundingClientRect().top + at * rowHeight;
    if (top < 0) box.scrollTop += top - rowHeight;
    else if (top + rowHeight > box.clientHeight) box.scrollTop += top + 2 * rowHeight - box.clientHeight;
  }, [current, at < 0, rowHeight]);

  return (
    <ul
      ref={list}
      aria-label={label}
      style={{ height: rows.length * rowHeight }}
      className={cx("relative", className)}
      onFocus={(e) => (focused.current = (e.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row ?? null)}
      onBlur={() => (focused.current = null)}
    >
      {rows.slice(from, to).map((row, i) => (
        <li key={row.key} data-row={row.key} aria-setsize={rows.length} aria-posinset={from + i + 1} className="absolute inset-x-0" style={{ top: (from + i) * rowHeight, height: rowHeight - 1 }}>
          {children(row)}
        </li>
      ))}
    </ul>
  );
}
