import { useState } from "react";

const drafts = new Map<string, unknown>();

/** State of a form half filled: still there when the user comes back from another view, until it is forgotten. */
export function useDraft<T>(key: string, start: () => T) {
  const [value, setValue] = useState<T>(() => (drafts.has(key) ? (drafts.get(key) as T) : start()));
  const change = (next: T) => {
    drafts.set(key, next);
    setValue(next);
  };
  const forget = () => {
    drafts.delete(key);
    setValue(start());
  };
  return [value, change, forget] as const;
}
