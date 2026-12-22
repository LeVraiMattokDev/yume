import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { effectiveEffort } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { IconCheck, IconEffort } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

/** Known levels are translated; others show as the agent names them. */
export function effortLabel(level: string, t: Messages) {
  return t.effort.levels[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
}

const BARS: Record<string, number> = { minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 5, ultra: 5, persistent: 5 };

/** Bars lit in the effort icon (0: the agent's own setting). */
export const effortBars = (level: string | null) => (level ? (BARS[level] ?? 3) : 0);

/**
 * Reasoning effort chip, next to the agent picker. Offers only the levels the model accepts
 * and stays hidden for models without an effort setting.
 */
export function EffortPicker({
  value,
  efforts,
  onChange,
  disabled,
  prefer = "up",
  compact = false,
  openRequest = 0,
}: {
  value: string | null;
  efforts: string[] | undefined;
  onChange: (effort: string | null) => void;
  disabled?: boolean;
  prefer?: "up" | "down";
  /** During a turn: the label waits for more room, Steer, Queue and Stop come first. */
  compact?: boolean;
  /** Opens the menu each time it changes (the /effort command). */
  openRequest?: number;
}) {
  const [open, setOpen] = useState(false);
  const available = Boolean(efforts?.length);
  const handled = useRef(openRequest);
  useEffect(() => {
    if (openRequest === handled.current) return;
    handled.current = openRequest;
    if (!disabled && available) setOpen(true);
  }, [openRequest, disabled, available]);
  const anchor = useRef<HTMLButtonElement>(null);
  const t = useT();
  if (!efforts?.length) return null;
  // A level the model lacks shows as the one actually sent.
  const current = effectiveEffort(value, efforts);
  const label = current ? effortLabel(current, t) : t.effort.auto;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t.effort.title(label)}
        className={cx(
          "yume-press flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-chip px-2 text-sm whitespace-nowrap transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60",
          open ? "bg-cloud-line text-ink" : "text-ink-soft",
        )}
      >
        <IconEffort level={effortBars(current)} width={16} height={16} className="shrink-0" />
        {/* Shown once the composer is wide enough (its container query), after the mode's label. */}
        <span className={compact ? "hidden @min-[45rem]/composer:inline" : "hidden @xl/composer:inline"}>{label}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={304} prefer={prefer} label={t.effort.label}>
        <div className="px-4 pt-3 pb-1">
          <p className="text-xs font-semibold text-ink-mute">{t.effort.label}</p>
          <p className="text-xs text-ink-mute">{t.effort.hint}</p>
        </div>
        <div className="p-1.5 pt-0" role="listbox" aria-label={t.effort.label}>
          {[null, ...efforts].map((level) => {
            const checked = level === current;
            return (
              <button
                key={level ?? "auto"}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(level);
                  setOpen(false);
                }}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-item yume-item px-2.5 py-2 text-left",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <IconEffort level={effortBars(level)} width={16} height={16} className={cx("shrink-0", checked ? "text-white" : "text-ink-mute")} />
                <span className="shrink-0 text-sm font-medium">{level ? effortLabel(level, t) : t.effort.auto}</span>
                <span className={cx("min-w-0 flex-1 truncate text-right text-xs", checked ? "text-white/75" : "text-ink-mute")}>{level ? "" : t.effort.autoHint}</span>
                {checked && <IconCheck width={16} height={16} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
