import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { kbd } from "../lib/kbd.ts";

const DELAY = 450;

/**
 * Small label over a control, shown on hover (after a short delay) and on keyboard focus, never
 * on a mouse click. Wraps one element without changing the layout (`display: contents`).
 * `keys` adds a shortcut in the `kbd()` format: <Tooltip label="New thread" keys="Mod+N">.
 */
export function Tooltip({
  label,
  keys,
  side = "top",
  children,
}: {
  label: ReactNode;
  keys?: string;
  side?: "top" | "bottom";
  children: ReactNode;
}) {
  const wrap = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const id = useId();

  const target = () => wrap.current?.firstElementChild as HTMLElement | null | undefined;
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const hide = () => {
    clear();
    setOpen(false);
  };
  const show = (delay: number) => {
    clear();
    if (delay <= 0) setOpen(true);
    else timer.current = setTimeout(() => setOpen(true), delay);
  };

  useEffect(() => clear, []);

  // The described element points to the tip while it shows, for screen readers.
  useEffect(() => {
    const el = target();
    if (!el || !open) return;
    const before = el.getAttribute("aria-describedby");
    el.setAttribute("aria-describedby", before ? `${before} ${id}` : id);
    return () => {
      if (before) el.setAttribute("aria-describedby", before);
      else el.removeAttribute("aria-describedby");
    };
  }, [open, id]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const a = target()?.getBoundingClientRect();
    const t = tip.current?.getBoundingClientRect();
    if (!a) return;
    const w = t?.width ?? 0;
    const h = t?.height ?? 0;
    const gap = 6;
    const below = side === "bottom" ? a.bottom + gap + h < window.innerHeight - 8 : a.top - gap - h < 8;
    const left = Math.max(8, Math.min(a.left + a.width / 2 - w / 2, window.innerWidth - w - 8));
    setPos({ left, top: below ? a.bottom + gap : a.top - gap - h, below });
    // Measured once with the tip rendered hidden, then placed.
  }, [open, side, pos === null]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onScroll = () => setOpen(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  return (
    <span
      ref={wrap}
      className="contents"
      onMouseEnter={() => show(DELAY)}
      onMouseLeave={hide}
      onMouseDown={hide}
      onFocus={(e) => {
        // Keyboard focus only: a click already shows what the control does.
        if ((e.target as HTMLElement).matches?.(":focus-visible")) show(0);
      }}
      onBlur={hide}
    >
      {children}
      {open &&
        createPortal(
          <div
            ref={tip}
            id={id}
            role="tooltip"
            style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999, visibility: "hidden" }}
            className="pointer-events-none fixed animate-[yume-fade_var(--motion-enter)_var(--ease-out)_both] z-[60] flex max-w-64 items-center gap-2 rounded-chip bg-ink px-2 py-1 text-xs font-medium text-cloud shadow-[var(--shadow-ink-sm)]"
          >
            <span className="min-w-0 wrap-anywhere">{label}</span>
            {keys && <kbd className="shrink-0 font-sans whitespace-nowrap text-cloud/70">{kbd(keys)}</kbd>}
          </div>,
          document.body,
        )}
    </span>
  );
}
