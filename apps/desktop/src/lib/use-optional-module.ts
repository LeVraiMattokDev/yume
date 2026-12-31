import { useSyncExternalStore } from "react";

const empty = () => undefined;
const skip = () => empty;

/** All readers share one import. Retry after a network failure on reconnect or the next mount. */
export function optionalModule<T extends object>(read: () => Promise<T>) {
  let loaded: T | undefined;
  let loading = false;
  const readers = new Set<() => void>();
  const current = () => loaded;
  const load = () => {
    if (loaded || loading) return;
    loading = true;
    void read().then(
      (module) => {
        loaded = module;
        window.removeEventListener("online", load);
        for (const notify of readers) notify();
        readers.clear();
      },
      () => {
        loading = false;
        if (readers.size) window.addEventListener("online", load, { once: true });
      },
    );
  };
  const subscribe = (notify: () => void) => {
    if (loaded) return empty;
    readers.add(notify);
    load();
    return () => {
      readers.delete(notify);
      if (!readers.size) window.removeEventListener("online", load);
    };
  };
  return function useModule(enabled = true) {
    return useSyncExternalStore(enabled ? subscribe : skip, enabled ? current : empty, empty);
  };
}
