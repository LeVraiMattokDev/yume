import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@yume/ui";

/** `name`: the accessible name when the label is not plain text (an icon alone, a count). */
export type SegmentOption<T extends string> = { id: T; label: ReactNode; title?: string; icon?: ReactNode; name?: string; disabled?: boolean };

/**
 * Arrow keys of a radio group: Left/Up and Right/Down move and select (wrapping), Home and End
 * jump to the ends. Returns the id to select, or null for other keys.
 */
export function radioStep<T>(key: string, ids: readonly T[], value: T): T | null {
  const i = Math.max(0, ids.indexOf(value));
  const n = ids.length;
  if (!n) return null;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return ids[(i + 1) % n]!;
    case "ArrowLeft":
    case "ArrowUp":
      return ids[(i - 1 + n) % n]!;
    case "Home":
      return ids[0]!;
    case "End":
      return ids[n - 1]!;
    default:
      return null;
  }
}

/** Keyboard of a radio group whose buttons carry `data-radio={id}`: select, then move the focus. */
export function onRadioKey<T extends string>(e: KeyboardEvent<HTMLElement>, ids: readonly T[], value: T, onChange: (id: T) => void) {
  const next = radioStep(e.key, ids, value);
  if (next === null) return;
  e.preventDefault();
  if (next !== value) onChange(next);
  e.currentTarget.querySelector<HTMLElement>(`[data-radio="${CSS.escape(next)}"]`)?.focus();
}

/**
 * A few short choices side by side (Local / Worktree, language, mode, transport).
 * The active pill is measured from the selected option, so it sits exactly centered in the
 * track (same gap on every side) and slides when the choice changes.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
  tone = "paper",
  className,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (id: T) => void;
  /** sm: compact rows; md: in panels. */
  size?: "sm" | "md";
  /** paper: on cloud paper (panels, settings); float: over the painting itself (home screen), on its own paper pill. */
  tone?: "paper" | "float";
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<T, HTMLButtonElement>());
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  // No slide on the first placement, only when the value changes afterwards.
  const [animated, setAnimated] = useState(false);

  useLayoutEffect(() => {
    const place = () => {
      const el = items.current.get(value);
      if (el) setThumb({ x: el.offsetLeft, w: el.offsetWidth });
    };
    place();
    // Labels change width with the language and once the font has loaded.
    const observer = new ResizeObserver(place);
    if (track.current) observer.observe(track.current);
    for (const el of items.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [value, options.length]);

  useLayoutEffect(() => {
    if (!thumb || animated) return;
    const id = requestAnimationFrame(() => setAnimated(true));
    return () => cancelAnimationFrame(id);
  }, [thumb, animated]);

  const height = size === "sm" ? "h-6" : "h-7 phone:h-9";
  const float = tone === "float";

  return (
    <div
      ref={track}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) =>
        onRadioKey(
          e,
          options.filter((o) => !o.disabled).map((o) => o.id),
          value,
          onChange,
        )
      }
      className={cx(
        "relative inline-flex shrink-0 items-center p-[3px]",
        float ? "rounded-full bg-cloud/95 shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5" : "rounded-chip bg-cloud-line/70",
        className,
      )}
    >
      {thumb && (
        <span
          aria-hidden
          className={cx(
            "absolute top-[3px] bottom-[3px] left-0",
            float ? "rounded-full bg-cloud-line" : "rounded-[calc(var(--radius-chip)-3px)] bg-cloud-warm shadow-[0_0_0_1px_rgb(13_31_71/0.07),0_0_6px_rgb(13_31_71/0.08)]",
            animated && "yume-thumb",
          )}
          style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }}
        />
      )}
      {options.map((o) => {
        const active = o.id === value;
        return (
          <button
            key={o.id}
            ref={(el) => {
              if (el) items.current.set(o.id, el);
              else items.current.delete(o.id);
            }}
            type="button"
            role="radio"
            aria-checked={active}
            // Roving focus: Tab enters on the selected choice, arrows move between them.
            tabIndex={active || (!options.some((x) => x.id === value) && o === options[0]) ? 0 : -1}
            data-radio={o.id}
            aria-label={o.name}
            title={o.title}
            disabled={o.disabled}
            onClick={() => onChange(o.id)}
            className={cx(
              "yume-item relative z-10 inline-flex items-center justify-center gap-1.5 leading-none font-medium whitespace-nowrap transition-colors",
              height,
              float ? "rounded-full px-3 text-sm" : "rounded-[calc(var(--radius-chip)-3px)] px-2.5 text-xs",
              active ? "text-ink" : o.disabled ? "text-ink-mute/60" : "text-ink-mute hover:text-ink",
            )}
          >
            {o.icon && <span className={cx("grid size-3.5 place-items-center [&>svg]:size-3.5", o.label != null && o.label !== false && "-ml-0.5")}>{o.icon}</span>}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
