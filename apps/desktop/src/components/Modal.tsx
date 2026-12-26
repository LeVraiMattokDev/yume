import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { touchOnly } from "../lib/phone.ts";
import { IconClose } from "./icons.tsx";
import { Tooltip } from "./Tooltip.tsx";

/** True while the open panel plays its exit animation (set by App). */
export const PanelClosing = createContext(false);

const FOCUSABLE =
  'button:not(:disabled, [tabindex="-1"]), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Open modals, newest last: only the top one answers Escape. */
const stack: { close: () => void }[] = [];

/** Whether a modal (Settings, MCP, shortcuts, a dialog) is open: global shortcuts stay quiet behind it. */
export const modalOpen = () => stack.length > 0 || document.querySelector('[aria-modal="true"]') !== null;

/** Closes every open modal as its own button would: one that holds unsaved input asks first. */
export const closeModals = () => stack.toReversed().forEach((modal) => modal.close());

/**
 * Panel over the app (Settings, Usage, What's new): Escape or a click outside closes it.
 * The focus moves in on open (the field marked `data-autofocus`, else the page, which the arrows then scroll),
 * Tab stays inside, and the focus goes back where it was on close. With `dirty`, closing asks first, so a half typed form survives.
 */
export function Modal({
  title,
  onClose,
  width = 640,
  tall = false,
  steady = false,
  nav,
  actions,
  dirty = false,
  children,
}: {
  title: string;
  onClose: () => void;
  width?: number;
  /** As tall as the window allows, whatever the content: it never resizes as the content changes. */
  tall?: boolean;
  /** One height, for a page that changes as it is used: a search, a form that opens. */
  steady?: boolean;
  /** List of the panes, on the left of the one that shows. The panel is then steady. */
  nav?: ReactNode;
  /** Buttons next to the close button. */
  actions?: ReactNode;
  /** Unsaved input inside: closing asks to discard it first. */
  dirty?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const closing = useContext(PanelClosing);
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const latest = useRef({ dirty, asking, onClose });
  latest.current = { dirty, asking, onClose };

  const requestClose = () => {
    if (latest.current.dirty) setAsking(true);
    else latest.current.onClose();
  };
  const requestRef = useRef(requestClose);
  requestRef.current = requestClose;
  useBack(!closing, requestClose);

  useEffect(() => {
    if (!dirty) setAsking(false);
  }, [dirty]);

  // The question takes the focus, and gives it back to the field when the answer is to keep editing.
  useEffect(() => {
    if (!asking) return;
    const before = document.activeElement as HTMLElement | null;
    keep.current?.focus();
    return () => (box.current?.contains(before) ? before : box.current)?.focus({ preventScroll: true });
  }, [asking]);

  // Stack, Escape, initial focus and focus return.
  useEffect(() => {
    const me = { close: () => requestRef.current() };
    stack.push(me);
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    if (el && !el.contains(document.activeElement)) {
      // A form marks its first field with data-autofocus; a page of settings takes the focus itself.
      // So does any window on a phone, whose keyboard would come up over half of it.
      const field = touchOnly() ? null : el.querySelector<HTMLElement>("[data-autofocus]");
      (field ?? body.current)?.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || stack[stack.length - 1] !== me) return;
      e.preventDefault();
      if (latest.current.asking) setAsking(false);
      else requestRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(me), 1);
      const active = document.activeElement;
      const lost = !active || active === document.body || el?.contains(active);
      if (lost && before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const trap = (e: ReactKeyboardEvent) => {
    const el = box.current;
    const from = e.target as Node;
    if (e.key !== "Tab" || e.defaultPrevented || !el || !el.contains(from)) return;
    const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
    // The browser finds the next one, unless the window has none left on that side.
    const side = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    if (stops.some((x) => from.compareDocumentPosition(x) & side)) return;
    e.preventDefault();
    stops.at(e.shiftKey ? -1 : 0)?.focus();
  };

  const page = (
    <div ref={body} tabIndex={-1} className={cx("yume-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-7 py-6 outline-none phone:px-4 phone:py-4", (tall || steady) && "[scrollbar-gutter:stable]")}>
      {children}
    </div>
  );

  return (
    <div
      data-closing={closing || undefined}
      className="yume-backdrop fixed inset-0 z-40 grid place-items-center bg-[rgb(9_24_61/0.35)] p-6 pointer-coarse:absolute phone:pt-[max(0.5rem,var(--safe-top))] phone:pr-[max(0.5rem,var(--safe-right))] phone:pb-[max(0.5rem,var(--safe-bottom))] phone:pl-[max(0.5rem,var(--safe-left))]"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // The click would take the focus away from the question.
        e.preventDefault();
        requestClose();
      }}
    >
      <section
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={trap}
        style={{ maxWidth: width }}
        className={cx(
          "yume-panel flex w-full flex-col overflow-hidden rounded-panel bg-cloud shadow-[var(--shadow-ink-lg)] outline-none",
          nav || steady ? "h-full max-h-160 phone:max-h-full" : tall ? "h-full" : "max-h-full",
        )}
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-cloud-line px-7 pt-5 pb-4 phone:px-4 phone:pt-3 phone:pb-3">
          <h1 className={cx("min-w-0 flex-1 truncate font-display text-xl font-medium text-ink", asking && "phone:hidden")}>{title}</h1>
          {asking ? (
            <div role="alert" className="flex items-center gap-2 phone:flex-1">
              <span className="text-sm text-ink-soft phone:flex-1">{t.modal.discard}</span>
              <button
                ref={keep}
                type="button"
                onClick={() => setAsking(false)}
                className="yume-press rounded-chip px-2.5 py-1.5 text-sm font-medium text-ink hover:bg-cloud-line"
              >
                {t.modal.keep}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAsking(false);
                  onClose();
                }}
                className="yume-press rounded-chip bg-ember px-2.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]"
              >
                {t.modal.discardConfirm}
              </button>
            </div>
          ) : (
            <>
              {actions}
              <Tooltip label={t.common.close} keys="Esc">
                <button type="button" onClick={requestClose} className="yume-press rounded-icon p-1.5 text-ink-mute hover:bg-cloud-line hover:text-ink" aria-label={t.common.close}>
                  <IconClose />
                </button>
              </Tooltip>
            </>
          )}
        </header>
        {nav ? (
          <div className="flex min-h-0 flex-1">
            {nav}
            {page}
          </div>
        ) : (
          page
        )}
      </section>
    </div>
  );
}

/** Titled group of rows inside a panel. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-xs font-semibold tracking-wide text-ink-mute uppercase">{title}</h2>
      <div className="divide-y divide-cloud-line rounded-bubble bg-cloud-warm px-4 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">{children}</div>
    </section>
  );
}

/** One setting: short label on the left, control on the right. */
export function Row({ label, hint, wide, children }: { label: ReactNode; hint?: ReactNode; /** A field: all the width of a phone. */ wide?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-4 py-2.5 phone:flex-wrap phone:gap-y-2">
      <div className="min-w-0 flex-1 phone:basis-36">
        <div className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{label}</div>
        {hint && <div className="text-xs text-ink-mute [overflow-wrap:anywhere]">{hint}</div>}
      </div>
      <div className={cx("flex shrink-0 items-center gap-2 phone:-my-1.5 phone:ml-auto phone:max-w-full phone:overflow-x-auto phone:overflow-y-hidden phone:p-1.5", wide && "phone:w-full")}>{children}</div>
    </div>
  );
}

/** Small on/off switch. */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-sky" : "bg-cloud-shade",
      )}
    >
      <span className={cx("absolute top-0.5 size-5 rounded-full bg-white shadow-[var(--shadow-ink-sm)] transition-[left]", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

/** Secondary button used in panels. */
export function SoftButton({ children, onClick, disabled, title }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  const button = (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="yume-press flex items-center gap-1.5 rounded-chip px-2.5 py-1.5 text-sm font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50"
    >
      {children}
    </button>
  );
  return title ? <Tooltip label={title}>{button}</Tooltip> : button;
}
