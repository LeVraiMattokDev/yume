import { createContext, useContext, useEffect, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { IconClose } from "./icons.tsx";

/** True while the open panel plays its exit animation (set by App). */
export const PanelClosing = createContext(false);

/** Panel over the app (Settings, Usage, What's new): Escape or a click outside closes it. */
export function Modal({
  title,
  onClose,
  width = 640,
  actions,
  children,
}: {
  title: string;
  onClose: () => void;
  width?: number;
  /** Buttons next to the close button. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const closing = useContext(PanelClosing);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-closing={closing || undefined}
      className="yume-backdrop fixed inset-0 z-40 grid place-items-center bg-[rgb(9_24_61/0.35)] p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ maxWidth: width }}
        className="yume-panel flex max-h-full w-full flex-col overflow-hidden rounded-[var(--radius-panel)] bg-cloud shadow-[var(--shadow-ink-lg)]"
      >
        <header className="flex items-center gap-3 border-b border-cloud-line px-7 pt-5 pb-4">
          <h1 className="min-w-0 flex-1 truncate text-lg font-medium text-ink">{title}</h1>
          {actions}
          <button type="button" onClick={onClose} className="yume-press rounded-lg p-1.5 text-ink-mute hover:bg-cloud-line hover:text-ink" aria-label={t.common.close}>
            <IconClose />
          </button>
        </header>
        <div className="yume-scroll min-h-0 flex-1 overflow-y-auto px-7 py-6">{children}</div>
      </section>
    </div>
  );
}

/** Titled group of rows inside a panel. */
export function Section({ title, children, className, id }: { title: string; children: ReactNode; className?: string; id?: string }) {
  return (
    <section data-section={id} className={cx("scroll-mt-2 space-y-2", className)}>
      <h2 className="text-xs font-semibold tracking-wide text-ink-mute uppercase">{title}</h2>
      <div className="divide-y divide-cloud-line rounded-[var(--radius-bubble)] bg-cloud-warm px-4 shadow-[inset_0_0_0_1px_var(--color-cloud-line)]">{children}</div>
    </section>
  );
}

/** One setting: short label on the left, control on the right. */
export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{label}</div>
        {hint && <div className="truncate text-xs text-ink-mute">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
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
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="yume-press flex items-center gap-1.5 rounded-[var(--radius-chip)] px-2.5 py-1.5 text-sm font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50"
    >
      {children}
    </button>
  );
}
