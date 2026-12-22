import type { ReactNode } from "react";
import { cx } from "@yume/ui";

export const FIELD = "w-full rounded-chip bg-cloud-warm px-3 py-2 text-sm text-ink ring-1 ring-cloud-shade outline-none placeholder:text-ink-mute/70 focus:ring-2 focus:ring-glow";

/** A visible label above its field (the placeholder only shows an example). */
export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cx("block min-w-0", className)}>
      <span className="mb-1 flex items-baseline gap-2 text-xs font-medium text-ink-soft">
        {label}
        {hint && <span className="truncate font-normal text-ink-mute">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
