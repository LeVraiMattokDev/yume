import { useRef, useState } from "react";
import { MAX_TERMINAL_SLOTS, type TerminalSummary } from "@yume/protocol";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { freeTerminalSlot, terminalSlots } from "../lib/terminal-tabs.ts";
import { IconClose, IconPlus, IconTrash } from "./icons.tsx";
import { Popover } from "./Popover.tsx";
import { onRadioKey } from "./Segmented.tsx";

export const terminalAction =
  "grid h-7 w-6 shrink-0 place-items-center rounded-chip hover:bg-white/10 hover:text-night-ink disabled:opacity-50 @min-[20rem]/terminal:w-7";

export function TerminalTabs({
  live, slot, panelId, disabled, busy, onSelect,
}: {
  live: TerminalSummary[];
  slot: number;
  panelId: string;
  disabled: boolean;
  busy: boolean;
  onSelect: (slot: number, focusShell: boolean) => void;
}) {
  const t = useT();
  const slots = terminalSlots(live, slot);
  const free = freeTerminalSlot(slots);
  return (
    <>
      <div
        role="tablist"
        aria-label={t.thread.terminal}
        className="flex shrink-0 items-center rounded-chip bg-black/10 font-medium tabular-nums"
        onKeyDown={(e) => {
          if (!disabled) onRadioKey(e, slots.map(String), String(slot), (next) => onSelect(Number(next), false));
        }}
      >
        {slots.map((n) => {
          const shell = live.find((item) => item.slot === n)?.shell.split(/[\\/]/).pop();
          const label = t.terminal.tab(n);
          return (
            <button
              type="button" key={n} role="tab" id={`${panelId}-${n}`}
              data-radio={n} data-terminal-slot={n}
              aria-controls={panelId} aria-label={label} aria-selected={n === slot}
              tabIndex={n === slot ? 0 : -1}
              title={shell ? `${label} · ${shell}` : label}
              disabled={disabled}
              className={cx(terminalAction, n === slot && "bg-white/15 text-night-ink")}
              onClick={() => onSelect(n, true)}
            >
              {n}
            </button>
          );
        })}
      </div>
      <button
        type="button" data-terminal-add
        aria-label={t.terminal.add}
        title={free ? t.terminal.add : t.terminal.limit(MAX_TERMINAL_SLOTS)}
        disabled={disabled || busy || !free}
        className={terminalAction}
        onClick={() => free && onSelect(free, true)}
      >
        <IconPlus width={15} height={15} />
      </button>
    </>
  );
}

/** Unmounted with its shell, so confirmation can never be reused for another terminal. */
export function StopTerminal({
  slot, running, disabled, onStop,
}: {
  slot: number;
  running: boolean;
  disabled: boolean;
  onStop: () => void;
}) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [confirm, setConfirm] = useState(false);
  const label = running ? t.terminal.stop(slot) : t.terminal.closeTab(slot);
  return (
    <>
      <button
        type="button" ref={anchor} data-terminal-stop
        title={label} aria-label={label} disabled={disabled}
        aria-haspopup={running ? "dialog" : undefined} aria-expanded={running ? confirm : undefined}
        className={terminalAction}
        onClick={() => running ? setConfirm(!confirm) : onStop()}
      >
        {running ? <IconTrash width={15} height={15} /> : <IconClose width={15} height={15} />}
      </button>
      <Popover anchor={anchor} open={confirm && !disabled} onClose={() => setConfirm(false)} width={272} align="end" label={label}>
        <div className="yume-scroll overflow-y-auto p-4 text-sm">
          <p className="font-semibold">{label}</p>
          <p className="mt-1 text-ink-soft">{t.terminal.stopNote}</p>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(false)} className="h-8 rounded-chip px-2.5 hover:bg-cloud-line">{t.common.cancel}</button>
            <button
              type="button" data-terminal-confirm disabled={disabled}
              onClick={() => { setConfirm(false); onStop(); }}
              className="yume-press h-8 rounded-chip bg-ember px-3 font-medium text-white"
            >
              {t.composer.stop}
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}
