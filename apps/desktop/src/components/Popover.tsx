import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import { usePresence } from "../lib/presence.ts";

/**
 * Popover rendered in the body (above everything, z-50), placed against its anchor:
 * up or down depending on available room, height capped to the free space,
 * never outside the window. Closes on outside click and Escape.
 */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  width,
  prefer = "up",
  align = "start",
  className,
  label,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width: number;
  prefer?: "up" | "down";
  align?: "start" | "end";
  className?: string;
  label?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; origin: string } | null>(null);
  const { mounted, closing } = usePresence(open);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const margin = 12;
      const gap = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(width, vw - margin * 2);
      let left = align === "start" ? a.left : a.right - w;
      left = Math.max(margin, Math.min(left, vw - w - margin));
      const above = a.top - gap - margin;
      const below = vh - a.bottom - gap - margin;
      const up = prefer === "up" ? above >= 240 || above >= below : !(below >= 240 || below >= above);
      // Grows out of the trigger: origin on the side and at the horizontal center of the anchor.
      const x = Math.max(0, Math.min(w, a.left + a.width / 2 - left));
      const origin = `${Math.round(x)}px ${up ? "100%" : "0"}`;
      setPos(up ? { left, bottom: vh - a.top + gap, maxHeight: above, origin } : { left, top: a.bottom + gap, maxHeight: below, origin });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchor, width, prefer, align]);

  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchor.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose, anchor]);

  if (!mounted || !pos) return null;
  const up = pos.bottom !== undefined;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      data-closing={closing || undefined}
      style={
        {
          left: pos.left,
          top: pos.top,
          bottom: pos.bottom,
          width: Math.min(width, window.innerWidth - 24),
          maxHeight: pos.maxHeight,
          transformOrigin: pos.origin,
          "--pop-shift": up ? "6px" : "-6px",
        } as React.CSSProperties
      }
      className={cx(
        "yume-pop fixed z-50 flex flex-col overflow-hidden rounded-[var(--radius-bubble)] bg-cloud-warm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
