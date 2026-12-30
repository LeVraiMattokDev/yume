import { useEffect, useState } from "react";
import type { MessageHit } from "@yume/protocol";
import { call, useApp } from "../state/store.ts";
import type { ConnectionStatus } from "./daemon-client.ts";

/** One letter is in every message: only the titles are searched then. */
export const MIN_SEARCH = 2;
const DEBOUNCE_MS = 150;
/** A search this long says so; the usual one is over before that. */
const SLOW_MS = 500;
const NO_HITS: MessageHit[] = [];

/** Searches messages once typing pauses, and keeps results tied to their query. */
export function useMessageSearch(query: string) {
  const connection = useApp((s) => s.connection);
  const wanted = query.trim();
  const enabled = connection.state === "open" && wanted.length >= MIN_SEARCH;
  const [search, setSearch] = useState<{ query: string; connection: ConnectionStatus; hits?: MessageHit[]; slow?: boolean }>({ query: wanted, connection });
  const current = search.query === wanted && search.connection === connection ? search : { query: wanted, connection };
  if (current !== search) setSearch(current);

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    const search = async () => {
      // An older daemon cannot search: the palette keeps to the titles.
      const found = await call("threads.search", { query: wanted }, 60_000).catch(() => []);
      if (stale) return;
      clearTimeout(slowTimer);
      setSearch({ query: wanted, connection, hits: found });
    };
    const timer = setTimeout(() => void search(), DEBOUNCE_MS);
    const slowTimer = setTimeout(() => setSearch({ query: wanted, connection, slow: true }), SLOW_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
  }, [wanted, connection, enabled]);

  return { hits: current.hits ?? NO_HITS, pending: enabled && !current.hits, slow: current.slow };
}
