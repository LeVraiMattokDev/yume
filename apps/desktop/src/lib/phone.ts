import { useSyncExternalStore } from "react";

/**
 * A phone, upright or on its side. The desktop window is never this small (900 x 600 at least).
 * The same query as the `phone:` variant of `app.css`.
 */
export const PHONE_QUERY = "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";

const matches = (query: string) => typeof matchMedia === "function" && matchMedia(query).matches;

export const isPhone = () => matches(PHONE_QUERY);

/** A finger rather than a mouse and a keyboard: nothing takes the focus on its own, Enter makes a line. */
export const touchOnly = () => matches("(pointer: coarse)");

function watch(onChange: () => void) {
  const query = matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export const usePhone = () => useSyncExternalStore(watch, isPhone);
