import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { IconCheck, IconShield } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

/** Labels and hints live in i18n: `t.modes[id]`. */
export const MODES: ExecutionMode[] = ["approval-required", "auto-accept-edits", "full-access"];

/** Execution mode chip, next to the agent picker. */
export function ModeSelect({
  value,
  onChange,
  disabled,
  prefer = "up",
  openRequest = 0,
}: {
  value: ExecutionMode;
  onChange: (m: ExecutionMode) => void;
  disabled?: boolean;
  prefer?: "up" | "down";
  /** Opens the menu each time it changes (the /mode command). */
  openRequest?: number;
}) {
  const [open, setOpen] = useState(false);
  const handled = useRef(openRequest);
  useEffect(() => {
    if (openRequest === handled.current) return;
    handled.current = openRequest;
    if (!disabled) setOpen(true);
  }, [openRequest, disabled]);
  const anchor = useRef<HTMLButtonElement>(null);
  const t = useT();
  const current = t.modes[MODES.includes(value) ? value : "auto-accept-edits"];
  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t.modes.title(current.label)}
        className={cx(
          "yume-press flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-chip px-2 text-sm whitespace-nowrap transition-colors hover:bg-cloud-line disabled:opacity-60",
          open && "bg-cloud-line",
          value === "full-access" ? "text-ember-ink" : value === "approval-required" ? "text-sky-ink" : open ? "text-ink" : "text-ink-soft hover:text-ink",
        )}
      >
        <IconShield width={16} height={16} className="shrink-0" />
        {/* Shown once the composer is wide enough (its container query), before the effort's label. */}
        <span className="hidden @lg/composer:inline">{current.label}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={288} prefer={prefer} label={t.modes.label}>
        <p className="px-4 pt-3 pb-1 text-xs font-semibold text-ink-mute">{t.modes.label}</p>
        <div className="p-1.5 pt-0" role="listbox" aria-label={t.modes.label}>
          {MODES.map((id) => {
            const m = t.modes[id];
            const checked = id === value;
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                className={cx(
                  "flex w-full items-center gap-3 rounded-item yume-item px-2.5 py-2 text-left",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{m.label}</span>
                  <span className={cx("block text-xs", checked ? "text-white/75" : "text-ink-mute")}>{m.hint}</span>
                </span>
                {checked && <IconCheck width={16} height={16} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
