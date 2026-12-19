import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { IconCheck, IconShield } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

export const MODES: { id: ExecutionMode; label: string; hint: string }[] = [
  { id: "approval-required", label: "Ask", hint: "Asks first" },
  { id: "auto-accept-edits", label: "Auto-edit", hint: "Edits freely" },
  { id: "full-access", label: "Full access", hint: "Never asks" },
];

/** Execution mode chip, next to the agent picker. */
export function ModeSelect({
  value,
  onChange,
  disabled,
  prefer = "up",
}: {
  value: ExecutionMode;
  onChange: (m: ExecutionMode) => void;
  disabled?: boolean;
  prefer?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const current = MODES.find((m) => m.id === value) ?? MODES[1]!;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Mode: ${current.label}`}
        className={cx(
          "flex shrink-0 items-center gap-1.5 rounded-[var(--radius-chip)] px-2 py-1.5 text-sm transition-colors hover:bg-cloud-line disabled:opacity-60",
          value === "full-access" ? "text-ember" : value === "approval-required" ? "text-sky-ink" : "text-ink-soft",
        )}
      >
        <IconShield width={16} height={16} />
        <span className="hidden md:inline">{current.label}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={220} prefer={prefer} label="Mode">
        <div className="p-1.5" role="listbox" aria-label="Mode">
          {MODES.map((m) => {
            const checked = m.id === value;
            return (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(m.id);
                  setOpen(false);
                }}
                className={cx(
                  "flex w-full items-center gap-3 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <span className="min-w-0 flex-1 text-sm font-medium">{m.label}</span>
                <span className={cx("text-xs", checked ? "text-white/75" : "text-ink-mute")}>{m.hint}</span>
                {checked && <IconCheck width={16} height={16} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
