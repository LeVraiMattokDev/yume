import { useEffect, useState } from "react";
import type { MessageHit } from "@yume/protocol";
import { call, useApp } from "../state/store.ts";

/** One letter is in every message: only the titles are searched then. */
export const MIN_SEARCH = 2;
const DEBOUNCE_MS = 150;
const NO_HITS: MessageHit[] = [];

/** Searches messages once typing pauses, and keeps results tied to their query. */
export function useMessageSearch(query: string) {
  const connected = useApp((s) => s.connection.state === "open");
  const wanted = query.trim();
  const [search, setSearch] = useState<{ query: string; hits?: MessageHit[] }>({ query: wanted });
  const current = search.query === wanted ? search : { query: wanted };
  if (current !== search) setSearch(current);

  useEffect(() => {
    if (!connected || wanted.length < MIN_SEARCH) return;
    let stale = false;
    const timer = setTimeout(() => {
      void call("threads.search", { query: wanted }, 60_000).then(
        (hits) => {
          if (!stale) setSearch({ query: wanted, hits });
        },
        () => {
          if (!stale) setSearch({ query: wanted, hits: [] });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [connected, wanted]);

  return { hits: current.hits ?? NO_HITS, pending: connected && wanted.length >= MIN_SEARCH && current.hits === undefined };
}
