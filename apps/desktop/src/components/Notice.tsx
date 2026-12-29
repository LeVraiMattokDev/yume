import { useEffect } from "react";
import { dismissNotice, useApp } from "../state/store.ts";

/** What just failed, or has to be known, at the bottom of the window for a moment (at the top of a phone, clear of its keyboard). A click closes it. */
export function Notice() {
  const notice = useApp((s) => s.notice);

  useEffect(() => {
    if (!notice || notice.stays) return;
    const timer = setTimeout(dismissNotice, 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  return (
    <div
      role="alert"
      onClick={dismissNotice}
      className="yume-enter fixed bottom-5 left-1/2 z-[95] max-w-md -translate-x-1/2 rounded-control bg-night px-4 py-2.5 text-sm break-words whitespace-pre-line text-night-ink shadow-[var(--shadow-ink-lg)] pointer-coarse:absolute phone:inset-x-3 phone:top-[max(0.75rem,var(--safe-top))] phone:bottom-auto phone:max-w-none phone:translate-x-0"
    >
      {notice.text}
    </div>
  );
}
