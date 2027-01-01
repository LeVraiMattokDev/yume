import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { cx } from "@yume/ui";
import { followSelection } from "../lib/follow-selection.ts";
import { usePhone } from "../lib/phone.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import { rowAt, rowTops, treeKey, type RowHeights, type TreeRow } from "../lib/sidebar.ts";

/** Heights with the gap under the row, in pixels. They are known beforehand: the places need no measure. Taller under a finger. */
const DESK: RowHeights = { row: 33, under: 43 };
const PHONE: RowHeights = { row: 44, under: 54 };
export const useRowHeights = () => usePhone() ? PHONE : DESK;

/** Rows drawn past each edge of the view, and by how many the drawn part moves. */
const MARGIN = 12;
const STEP = 8;

const GLIDE: KeyframeAnimationOptions = { duration: 260, easing: "cubic-bezier(0.22, 0.8, 0.24, 1)" };
const GONE: KeyframeAnimationOptions = { duration: 140, easing: "ease-out", fill: "forwards" };
/** Sub-agents drop out of their thread one after the other, and settle with a short spring. */
const UNFOLD: KeyframeAnimationOptions = { duration: 300, easing: "cubic-bezier(0.3, 1.35, 0.5, 1)", fill: "backwards" };
const UNFOLD_STEP = 14;
/** A row glides from at most this far away. */
const MAX_GLIDE = 330;

/** The box the list scrolls in, marked by whoever holds the list. */
const boxOf = (list: RefObject<HTMLElement | null>) => list.current!.closest<HTMLElement>("[data-scroll-box]")!;

/** The rows in view, by index. */
function useWindow(list: RefObject<HTMLUListElement | null>, tops: number[]) {
  const [range, setRange] = useState({ from: 0, to: 40 });
  const places = useRef(tops);
  places.current = tops;
  const read = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const box = boxOf(list);
    if (!box) return;
    const top = box.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const from = Math.max(0, Math.floor((rowAt(places.current, top) - MARGIN) / STEP) * STEP);
    const to = Math.ceil((rowAt(places.current, top + box.clientHeight) + 1 + MARGIN) / STEP) * STEP;
    setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
  }, [list]);
  useLayoutEffect(read, [read, tops]);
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
 * The arrows go from row to row, and fold the threads that have sub-agents.
 */
export function RowList<T extends TreeRow>({
  rows,
  current,
  label,
  className,
  onFold,
  children,
}: {
  rows: T[];
  /** Row of what is on screen, brought into view when it changes. */
  current?: string;
  label: string;
  className?: string;
  onFold?: (key: string, on: boolean) => void;
  children: (row: T) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const heights = useRowHeights();
  const tops = useMemo(() => rowTops(rows, heights), [rows, heights]);
  const { from, to } = useWindow(list, tops);
  const last = useRef({ places: new Map<string, number>(), tops, drawn: new Map<string, HTMLElement>() });
  /** Row that holds the keyboard focus. */
  const focused = useRef<string | null>(null);
  /** Row the keyboard goes to, once it is drawn. */
  const wanted = useRef<string | null>(null);

  useLayoutEffect(() => {
    const before = last.current;
    const places = new Map(rows.map((row, i) => [row.key, i]));
    const drawn = new Map([...list.current!.querySelectorAll<HTMLElement>(":scope > [data-row]")].map((el) => [el.dataset.row!, el]));
    last.current = { places, tops, drawn };
    const next = wanted.current && drawn.get(wanted.current);
    if (next) {
      wanted.current = null;
      next.querySelector("button")?.focus({ preventScroll: true });
    }
    // The first rows of a list were there before it was.
    if (!before.places.size) return;

    if (!prefersReducedMotion()) {
      let unfolded = 0;
      for (const [key, el] of drawn) {
        const was = before.places.get(key);
        const now = places.get(key)!;
        if (was === undefined) {
          if (rows[now]!.depth) el.animate([{ opacity: 0, transform: "translateY(-10px)" }, {}], { ...UNFOLD, delay: Math.min(unfolded++, 9) * UNFOLD_STEP });
          else el.animate([{ opacity: 0, transform: "translateY(7px)" }, {}], GLIDE);
        } else if (before.tops[was] !== tops[now]) {
          const by = Math.max(-MAX_GLIDE, Math.min(MAX_GLIDE, before.tops[was]! - tops[now]!));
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
  }, [rows, from, to, tops]);

  const at = rows.findIndex((row) => row.key === current);
  useEffect(() => {
    if (!current || at < 0) return;
    const el = list.current!;
    return followSelection(boxOf(list), () => {
      const { places, tops } = last.current;
      const i = places.get(current) ?? 0;
      return { top: el.getBoundingClientRect().top + tops[i]!, height: tops[i + 1]! - tops[i]! };
    }, "row");
  }, [current, at < 0, heights]);

  const onKeyDown = (e: KeyboardEvent) => {
    const row = e.target instanceof HTMLButtonElement && e.target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!row || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = treeKey(rows, row, e.key);
    if (!step || ("fold" in step && !onFold)) return;
    e.preventDefault();
    if ("fold" in step) return onFold!(step.fold, step.on);
    const drawn = last.current.drawn.get(step.focus);
    if (drawn) return drawn.querySelector("button")?.focus();
    // Too far to be drawn: the list scrolls there first.
    wanted.current = step.focus;
    boxOf(list).scrollTop += list.current!.getBoundingClientRect().top - boxOf(list).getBoundingClientRect().top + tops[last.current.places.get(step.focus)!]!;
  };

  return (
    <ul
      ref={list}
      aria-label={label}
      style={{ height: tops.at(-1) }}
      className={cx("relative", className)}
      onFocus={(e) => (focused.current = (e.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row ?? null)}
      onBlur={() => (focused.current = null)}
      onKeyDown={onKeyDown}
    >
      {rows.slice(from, to).map((row, i) => (
        <li key={row.key} data-row={row.key} data-depth={row.depth || undefined} aria-setsize={rows.length} aria-posinset={from + i + 1} className="absolute inset-x-0" style={{ top: tops[from + i], height: tops[from + i + 1]! - tops[from + i]! - 1 }}>
          {children(row)}
        </li>
      ))}
    </ul>
  );
}
