import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { IconCheck, IconChevron } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

/** One choice among a few, each with its short explanation: a chip opening a list (the composer's pickers). */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; hint?: string }[]; onChange: (id: T) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === value) ?? options[0];
  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        className={cx("yume-press flex h-8 items-center gap-1.5 rounded-chip px-2.5 text-sm font-medium text-ink ring-1 ring-cloud-shade hover:bg-cloud-line", open && "bg-cloud-line")}
      >
        {current?.label}
        <IconChevron width={14} height={14} className={cx("text-ink-mute transition-transform", open && "rotate-180")} />
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={260} prefer="down" align="end" label={label}>
        <p className="px-4 pt-3 pb-1 text-xs font-semibold text-ink-mute">{label}</p>
        <div className="p-1.5 pt-0" role="listbox" aria-label={label}>
          {options.map((o) => {
            const checked = o.id === value;
            return (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(o.id);
                  setOpen(false);
                }}
                className={cx(
                  "yume-item flex w-full items-center gap-3 rounded-item px-2.5 py-2 text-left",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{o.label}</span>
                  {o.hint && <span className={cx("block text-xs", checked ? "text-white/75" : "text-ink-mute")}>{o.hint}</span>}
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
