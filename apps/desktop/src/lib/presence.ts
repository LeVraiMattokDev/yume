import { useEffect, useState } from "react";

/** Exit animations last this long (see `--motion-exit` in app.css). */
export const EXIT_MS = 140;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Keeps an element mounted while it animates out.
 * `mounted`: render it; `closing`: play the exit animation (it unmounts right after).
 */
export function usePresence(open: boolean, exitMs = EXIT_MS): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }
    const timer = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, exitMs]);
  return { mounted: open || mounted, closing: !open && mounted };
}

/** Like `usePresence` for a value: keeps the last non null value during the exit. */
export function useLingering<T>(value: T | null, exitMs = EXIT_MS): { value: T | null; closing: boolean } {
  const [last, setLast] = useState(value);
  useEffect(() => {
    if (value !== null) setLast(value);
  }, [value]);
  const { mounted, closing } = usePresence(value !== null, exitMs);
  return { value: value ?? (mounted ? last : null), closing };
}
