import { useEffect, useRef, useState, type ReactNode } from "react";
import { StreamingMark, cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { confirmStep, type Armed } from "../lib/context-menu.ts";
import type { RowState } from "../lib/sidebar.ts";
import { IconArchive, IconHand } from "./icons.tsx";
import { Tooltip } from "./Tooltip.tsx";

/** Look of a row by what it stands for: on screen, put away, or simply there. `holds`: what is on screen is folded in it. */
export const rowClass = (active: boolean, archived: boolean, holds = false) =>
  cx(
    "sidebar-row group relative flex h-full items-center rounded-chip transition-colors data-[menu-open]:bg-white/10",
    holds && "bg-white/10",
    active ? "bg-white/16 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]" : cx("hover:bg-white/8 hover:text-white", archived ? "text-white/75" : "text-white/85"),
  );

const ROW_BUTTON = "yume-item grid size-6 shrink-0 place-items-center rounded-icon text-white/80 hover:bg-white/15 hover:text-white data-[menu-open]:bg-white/15 phone:size-9";

/** Cover the provider icon without moving the label or the actions. */
export function ThreadNumber({ digit }: { digit: number }) {
  return (
    <kbd aria-hidden data-thread-number={digit}
      className="pointer-events-none absolute top-1/2 left-1.5 grid size-[19px] -translate-y-1/2 place-items-center rounded-[5px] bg-cloud-warm font-sans text-xs font-semibold text-sky-ink shadow-[var(--shadow-ink-sm)]">
      {digit}
    </kbd>
  );
}

/** Small square button of a row (24 px), shown on hover or focus in the row's fixed slot. */
export function RowButton({ label, onClick, children, menu }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: ReactNode; menu?: boolean }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-haspopup={menu ? "menu" : undefined}
        className={ROW_BUTTON}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Archives a row in one click. While an agent works on it, the first click only says that it would be stopped. */
export function ArchiveButton({ busy, onArchive }: { busy: () => boolean; onArchive: () => void }) {
  const t = useT();
  const [armed, setArmed] = useState<Armed>(null);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(timer);
  }, [armed]);

  const onClick = (e: React.MouseEvent) => {
    // The second half of a double click would land on the next row, which just took this place.
    if (e.detail > 1 && !armed) return;
    if (!busy()) return onArchive();
    const step = confirmStep(armed, "archive", Date.now());
    if (step === "arm") setArmed({ id: "archive", at: Date.now() });
    else if (step === "run") onArchive();
  };
  const label = armed ? t.archive.stop : t.sidebar.archive;
  return (
    <Tooltip label={label}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        data-armed={armed ? "" : undefined}
        className={armed ? "yume-item flex h-6 shrink-0 items-center rounded-icon bg-ember px-2 text-xs font-medium whitespace-nowrap text-white" : cx(ROW_BUTTON, "pointer-coarse:hidden")}
      >
        {armed ? t.archive.stop : <IconArchive width={16} height={16} />}
      </button>
    </Tooltip>
  );
}

/** What the agents of a row are up to. */
export function RowMark({ state }: { state: RowState }) {
  const t = useT();
  if (state === "running") return <StreamingMark label={t.common.running} />;
  if (state === "waiting") {
    return (
      <span role="img" aria-label={t.sidebar.needsApproval} title={t.sidebar.needsApproval} className="pointer-events-auto grid size-5 place-items-center rounded-full bg-glow text-night-deep">
        <IconHand width={14} height={14} />
      </span>
    );
  }
  const failed = state === "failed";
  return <span role="img" aria-label={failed ? t.common.error : t.sidebar.unread} className={cx("block size-2 rounded-full", failed ? "bg-ember" : "bg-current")} />;
}

/**
 * Right end of a row: the row's info (count, time, state) and its buttons share one grid cell, so the
 * slot keeps the width of the wider one and nothing reflows. The info fades out and the buttons fade
 * in on hover, on keyboard focus and while the row's menu is open. The question asked before an agent
 * is stopped takes the place of the menu button: in some languages it fills a narrow row.
 */
export function Slot({ info, children }: { info: ReactNode; children: ReactNode }) {
  return (
    // A finger hovers over nothing: the info and the buttons stand side by side for it.
    <span className="mr-1 grid h-6 shrink-0 items-center justify-items-end phone:h-9 pointer-coarse:flex">
      <span className="pointer-events-none flex items-center justify-end gap-1.5 pr-1 whitespace-nowrap transition-opacity [grid-area:1/1] group-hover:opacity-0 group-has-[:focus-visible]:opacity-0 group-data-[menu-open]:opacity-0 group-has-[[data-menu-open]]:opacity-0">
        {info}
      </span>
      <span className="flex opacity-0 transition-opacity has-[[data-armed]]:[&_[aria-haspopup]]:hidden [grid-area:1/1] group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-data-[menu-open]:opacity-100 group-has-[[data-menu-open]]:opacity-100 pointer-coarse:opacity-100">
        {children}
      </span>
    </span>
  );
}

/** Put on the text that `OverSlot` covers: its end fades out under the buttons. */
export const UNDER_SLOT =
  "[--over:-1.25rem] [mask-image:linear-gradient(to_left,transparent_var(--over),black_calc(var(--over)+1.25rem))] group-hover:[--over:3.25rem] group-has-[:focus-visible]:[--over:3.25rem] group-data-[menu-open]:[--over:3.25rem] group-has-[[data-menu-open]]:[--over:3.25rem] pointer-coarse:[--over:-1.25rem]!";

/** The buttons of a row that gives its whole width to its text: they come over the end of it. A finger has them beside it. */
export function OverSlot({ children }: { children: ReactNode }) {
  return (
    <span className="relative h-full w-0 pointer-coarse:order-last pointer-coarse:w-auto">
      <span className="pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 opacity-0 transition-opacity has-[[data-armed]]:[&_[aria-haspopup]]:hidden group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 group-data-[menu-open]:pointer-events-auto group-data-[menu-open]:opacity-100 group-has-[[data-menu-open]]:pointer-events-auto group-has-[[data-menu-open]]:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:h-full pointer-coarse:translate-y-0 pointer-coarse:items-center pointer-coarse:pr-1 pointer-coarse:opacity-100">
        {children}
      </span>
    </span>
  );
}

/** Inline rename field: Enter or a click elsewhere saves, Esc cancels (and never stops the agent). */
export function RenameInput({ value, label, maxLength, onDone }: { value: string; label: string; maxLength: number; onDone: (next: string | null, refocus: boolean) => void }) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (next: string | null, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(next, refocus);
  };
  const cancel = useRef(() => finish(null, true));
  // Before anything else hears it: a popover that holds the field closes on Escape at the document.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.activeElement !== input.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancel.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <input
      ref={input}
      autoFocus
      value={text}
      maxLength={maxLength}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text, false)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        finish(text, true);
      }}
      aria-label={label}
      className="h-8 w-full rounded-chip bg-cloud px-2 text-sm text-ink outline-none ring-2 ring-glow ring-inset"
    />
  );
}

/** Editing state of a row: focus goes back to the row's button once the field closes from the keyboard. */
export function useRename(save: (next: string) => void, current: string) {
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [editing]);
  const onDone = (next: string | null, back: boolean) => {
    refocus.current = back;
    setEditing(false);
    const value = next?.trim();
    if (value && value !== current) save(value);
  };
  return { editing, start: () => setEditing(true), button, onDone };
}
