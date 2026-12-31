import { useMemo, useSyncExternalStore } from "react";
import { useApp } from "../state/store.ts";

const drafts = new Map<string, { value: unknown }>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(key: string, draft?: { value: unknown }) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  for (const listener of listeners) listener();
}

/** A half-filled form belongs to the computer and item that opened it, even across remounts. */
export function useDraft<T>(key: string, start: () => T) {
  const id = useApp((s) => `${s.computerId}:${key}`);
  const read = () => drafts.get(id);
  const draft = useSyncExternalStore(subscribe, read, read);
  const value = useMemo(() => draft ? draft.value as T : start(), [id, draft]);
  const change = (next: T) => publish(id, { value: next });
  // An asynchronous submit owns the revision it read, even if a replacement has the same text.
  const forget = () => {
    if (read() !== draft) return false;
    publish(id);
    return true;
  };
  return [value, change, forget] as const;
}
