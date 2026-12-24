import { useEffect, useState } from "react";
import type { MessageHit } from "@yume/protocol";
import { call } from "../state/store.ts";

/** One letter is in every message: only the titles are searched then. */
export const MIN_SEARCH = 2;
const DEBOUNCE_MS = 150;
/** A search this long says so; the usual one is over before that. */
const SLOW_MS = 500;
const NO_HITS: MessageHit[] = [];

/** Searches messages once typing pauses, and keeps results tied to their query. */
export function useMessageSearch(query: string) {
  const wanted = query.trim();
  const [search, setSearch] = useState<{ query: string; hits?: MessageHit[]; slow?: boolean }>({ query: wanted });
  const current = search.query === wanted ? search : { query: wanted };
  if (current !== search) setSearch(current);

  useEffect(() => {
    if (wanted.length < MIN_SEARCH) return;
    let stale = false;
    const search = async () => {
      // An older daemon cannot search: the palette keeps to the titles.
      const found = await call("threads.search", { query: wanted }, 60_000).catch(() => []);
      if (stale) return;
      clearTimeout(slowTimer);
      setSearch({ query: wanted, hits: found });
    };
    const timer = setTimeout(() => void search(), DEBOUNCE_MS);
    const slowTimer = setTimeout(() => setSearch({ query: wanted, slow: true }), SLOW_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
  }, [wanted]);

  return { hits: current.hits ?? NO_HITS, pending: wanted.length >= MIN_SEARCH && !current.hits, slow: current.slow };
}
