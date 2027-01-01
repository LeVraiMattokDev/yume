import { useEffect, useRef, useState } from "react";

interface Read<T> {
  scope: string;
  data?: T;
  error?: string;
}

/** The last answers, so that coming back to a tab shows them at once while they are read again. */
const kept = new Map<string, unknown>();
const KEPT = 40;

function keep(scope: string, data: unknown) {
  kept.delete(scope);
  kept.set(scope, data);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
}

const recall = <T,>(scope: string | null): Read<T> | undefined => (scope !== null && kept.has(scope) ? { scope, data: kept.get(scope) as T } : undefined);

/**
 * Something read from the daemon, and read again each time `version` changes. `scope` names what it is
 * (null: nothing to read): another one starts afresh, a new version keeps the last answer on screen meanwhile, and
 * so does a failure. One read at a time: versions that pass during a read make a single one after it.
 */
export function useLive<T>(scope: string | null, version: unknown, load: () => Promise<T>, enabled = true): { data?: T; error?: string } {
  const [read, setRead] = useState<Read<T> | undefined>(() => recall(scope));
  const job = useRef<{ scope: string; busy: boolean; again: boolean } | null>(null);
  const latest = useRef(load);
  latest.current = load;
  const enabledNow = useRef(enabled);
  enabledNow.current = enabled;
  useEffect(() => {
    if (scope === null) {
      job.current = null;
      return;
    }
    if (!enabled) return;
    const mine = job.current?.scope === scope ? job.current : (job.current = { scope, busy: false, again: false });
    const run = () => {
      mine.busy = true;
      mine.again = false;
      void latest.current().then(
        (data): Read<T> => {
          keep(scope, data);
          return { scope, data };
        },
        (err: unknown): Read<T> => ({ ...recall<T>(scope), scope, error: err instanceof Error ? err.message : String(err) }),
      ).then((next) => {
        mine.busy = false;
        if (job.current !== mine) return;
        setRead(next);
        if (queuedReadWanted(enabledNow.current, mine.again)) run();
      });
    };
    if (mine.busy) mine.again = true;
    else run();
  }, [scope, version, enabled]);
  useEffect(() => () => { job.current = null; }, []);
  return (read?.scope === scope ? read : recall<T>(scope)) ?? {};
}

/** A queued re-read must not start after the window hid or the daemon disconnected. */
export function queuedReadWanted(enabled: boolean, again: boolean): boolean {
  return enabled && again;
}
