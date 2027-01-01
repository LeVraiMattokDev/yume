import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { toolTitle } from "../lib/requests.ts";
import { attempt, call, useApp } from "../state/store.ts";
import { IconCheck, IconShield } from "./icons.tsx";
import { Popover } from "./Popover.tsx";
import { AgentNote, ThreadAgents } from "./ThreadAgents.tsx";

/** Labels and hints live in i18n: `t.modes[id]`. */
export const MODES: ExecutionMode[] = ["approval-required", "auto-accept-edits", "full-access"];

/** Execution mode chip, next to the agent picker. With a `threadId`, its menu also takes back what was allowed for the whole thread, and says which providers its agent may use. */
export function ModeSelect({
  threadId,
  value,
  onChange,
  disabled,
  prefer = "up",
  openRequest = 0,
}: {
  threadId?: string | null;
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
  const [allowed, setAllowed] = useState<string[]>([]);
  /** Thread whose note is open: it stays with it when another one is shown. */
  const [noteOf, setNoteOf] = useState<string | null>(null);
  const connected = useApp((s) => s.connection.state === "open");
  // An answer may have added one, on this device or another.
  const asking = useApp((s) => s.approvals.filter((a) => a.threadId === threadId).length);
  useEffect(() => {
    // An older daemon does not know the question.
    if (threadId && connected) void call("approvals.allowed", { threadId }).then(setAllowed, () => {});
  }, [threadId, connected, asking, open]);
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
        <span className="group-data-[tight~=mode]/bar:hidden">{current.label}</span>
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
                  <span className={cx("block text-xs", checked ? "text-white/85" : "text-ink-mute")}>{m.hint}</span>
                </span>
                {checked && <IconCheck width={16} height={16} className="shrink-0" />}
              </button>
            );
          })}
        </div>
        {allowed.length > 0 && (
          <div className="border-t border-cloud-line pt-2 pr-2 pb-3 pl-4">
            <div className="flex items-center justify-between gap-2 text-xs text-ink-mute">
              {t.baku.allowed.title}
              <button
                type="button"
                onClick={() => {
                  attempt(call("approvals.askAgain", { threadId: threadId! }));
                  setOpen(false);
                }}
                className="shrink-0 rounded-chip px-2 py-1 font-medium text-sky-ink transition-colors hover:bg-sky/10 pointer-coarse:py-2.5"
              >
                {t.baku.allowed.remove}
              </button>
            </div>
            <p className="line-clamp-2 pr-2 text-sm wrap-anywhere">{allowed.map((name) => toolTitle(name, t)).join(", ")}</p>
          </div>
        )}
        {threadId && (
          <ThreadAgents
            threadId={threadId}
            onShowNote={() => {
              setOpen(false);
              setNoteOf(threadId);
            }}
          />
        )}
      </Popover>
      {noteOf && noteOf === threadId && <AgentNote threadId={noteOf} onClose={() => setNoteOf(null)} />}
    </>
  );
}
