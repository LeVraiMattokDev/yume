import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import { useBack } from "../lib/back.ts";
import { usePresence } from "../lib/presence.ts";
import { contextMenuOpen } from "./ContextMenu.tsx";

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const shown = (el: HTMLElement) => el.getClientRects().length > 0;

function options(box: Element): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>('[role="option"]')].filter((o) => shown(o) && !o.matches(":disabled"));
}

/** Where the keyboard lands in a list: the entry on show, else the chosen one, else the first. */
export function listEntry(box: Element | null | undefined): HTMLElement | null {
  if (!box) return null;
  const all = options(box);
  return all.find((o) => o.hasAttribute("data-active")) ?? all.find((o) => o.getAttribute("aria-selected") === "true") ?? all[0] ?? null;
}

function focusEl(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: "nearest" });
}

/**
 * Popover rendered in the body (above everything, z-50), placed against its anchor:
 * up or down depending on available room, as tall as its content (or `height`) but capped to the
 * free space, never outside the window. Down from a card marked `data-popover-edge`, it starts under
 * the card. Closes on outside click and Escape.
 *
 * Keyboard: on open the focus moves in (to the chosen entry of the first list, else the panel),
 * arrows move within a list (left and right between lists), Tab stays inside and counts each
 * list as one stop, and on close the focus goes back to the trigger unless the user clicked away.
 * `fallback` takes the place of a trigger that is hidden, when a command opened the popover.
 */
export function Popover({
  anchor,
  fallback,
  open,
  onClose,
  children,
  width,
  prefer = "up",
  align = "start",
  className,
  label,
  height,
}: {
  anchor: RefObject<HTMLElement | null>;
  fallback?: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width: number;
  prefer?: "up" | "down";
  align?: "start" | "end";
  className?: string;
  label?: string;
  /** Fixed height, whatever the content: it scrolls inside. Still capped to the free space. */
  height?: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; origin: string } | null>(null);
  const { mounted, closing } = usePresence(open);
  useBack(open, onClose);
  const placed = pos !== null;
  const trigger = () => (anchor.current && !shown(anchor.current) && fallback?.current) || anchor.current;
  // Give the focus back to the trigger on close, unless the user clicked somewhere else.
  const restore = useRef(true);
  const wasOpen = useRef(open);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = trigger()?.getBoundingClientRect();
      if (!a) return;
      const { bottom } = trigger()!.closest("[data-popover-edge]")?.getBoundingClientRect() ?? a;
      const margin = 12;
      const gap = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(width, vw - margin * 2);
      let left = align === "start" ? a.left : a.right - w;
      left = Math.max(margin, Math.min(left, vw - w - margin));
      const above = a.top - gap - margin;
      // The page of a phone is as tall as its keyboard lets it be, the window is not.
      const below = document.body.clientHeight - bottom - gap - margin;
      const up = prefer === "up" ? above >= 240 || above >= below : !(below >= 240 || below >= above);
      // Grows out of the trigger: origin on the side and at the horizontal center of the anchor.
      const x = Math.max(0, Math.min(w, a.left + a.width / 2 - left));
      const origin = `${Math.round(x)}px ${up ? "100%" : "0"}`;
      setPos(up ? { left, bottom: vh - a.top + gap, maxHeight: above, origin } : { left, top: bottom + gap, maxHeight: below, origin });
    };
    // Its own lists scroll inside it: only a scroll of the page around the anchor moves it.
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panel.current?.contains(e.target)) return;
      place();
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchor, width, prefer, align]);

  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Element;
      // The menu of one of its entries stands over it.
      if (t.closest('[role="menu"]')) return;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) {
        restore.current = false;
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !contextMenuOpen()) {
        e.stopPropagation();
        onClose();
        trigger()?.focus();
      }
    };
    // A click in a page (browser, artifact) never reaches this document: the focus leaves for it.
    const onBlur = () => {
      if (document.activeElement?.tagName !== "IFRAME") return;
      restore.current = false;
      onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, anchor]);

  // Into the panel once it is placed: the first list's entry, else the panel itself (never a
  // lone action button, so Enter cannot fire it by accident).
  useEffect(() => {
    const el = panel.current;
    if (!open || !placed || !el || el.contains(document.activeElement)) return;
    focusEl(listEntry(el.querySelector('[role="listbox"]')) ?? el);
  }, [open, placed]);

  useEffect(() => {
    if (open) restore.current = true;
    else if (wasOpen.current && restore.current) {
      const active = document.activeElement;
      const inside = !active || active === document.body || panel.current?.contains(active);
      // Not behind a modal that the chosen action just opened (Manage agents opens Settings).
      const modal = document.querySelector('[aria-modal="true"]');
      const a = trigger();
      if (inside && a?.isConnected && !(modal && !modal.contains(a))) a.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open, anchor]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const root = panel.current;
    if (!root || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement as HTMLElement | null;
    if (e.key === "Tab") {
      // A dialog keeps the focus: Tab cycles through its stops, a list being a single stop.
      const stops: HTMLElement[] = [];
      const lists = new Set<Element>();
      for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
        const option = el.getAttribute("role") === "option";
        if (!shown(el) || (el.tabIndex < 0 && !option)) continue;
        const box = option ? el.closest('[role="listbox"]') : null;
        if (!box) {
          stops.push(el);
        } else if (!lists.has(box)) {
          lists.add(box);
          const here = active?.getAttribute("role") === "option" && box.contains(active) ? active : listEntry(box);
          if (here) stops.push(here);
        }
      }
      if (stops.length === 0) return;
      e.preventDefault();
      const i = active ? stops.indexOf(active) : -1;
      const next = i < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
      focusEl(stops[next]);
      return;
    }
    if (active?.getAttribute("role") !== "option") return;
    const box = active.closest('[role="listbox"]');
    if (!box) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      const all = options(box);
      const i = all.indexOf(active);
      const n = all.length;
      const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      e.preventDefault();
      focusEl(all[next]);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      // Side by side lists (agents, then models): the arrow crosses to the other one.
      const boxes = [...root.querySelectorAll('[role="listbox"]')].filter((b) => options(b).length > 0);
      const target = boxes[boxes.indexOf(box) + (e.key === "ArrowRight" ? 1 : -1)];
      if (!target) return;
      e.preventDefault();
      focusEl(listEntry(target));
    }
  };

  if (!mounted || !pos) return null;
  const up = pos.bottom !== undefined;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-closing={closing || undefined}
      style={
        {
          left: pos.left,
          top: pos.top,
          bottom: pos.bottom,
          width: Math.min(width, window.innerWidth - 24),
          height: height === undefined ? undefined : Math.min(height, pos.maxHeight),
          maxHeight: pos.maxHeight,
          transformOrigin: pos.origin,
          "--pop-shift": up ? "6px" : "-6px",
        } as React.CSSProperties
      }
      className={cx(
        "yume-pop fixed z-50 flex flex-col overflow-hidden rounded-bubble bg-cloud-warm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade outline-none",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
