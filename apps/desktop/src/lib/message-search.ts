import { useEffect, useState } from "react";
import type { MessageHit } from "@yume/protocol";
import { call } from "../state/store.ts";

/** One letter is in every message: only the titles are searched then. */
export const MIN_SEARCH = 2;
const DEBOUNCE_MS = 150;
/** A search this long says so; the usual one is over before that. */
const SLOW_MS = 500;

/** Messages of every thread that hold the query, once the typing pauses. The previous ones stay until then, or until `slow`. */
export function useMessageSearch(query: string): { hits: MessageHit[]; slow: boolean } {
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [slow, setSlow] = useState(false);
  const wanted = query.trim();

  useEffect(() => {
    if (wanted.length < MIN_SEARCH) {
      setHits([]);
      return;
    }
    let stale = false;
    const search = async () => {
      // An older daemon cannot search: the palette keeps to the titles.
      const found = await call("threads.search", { query: wanted }, 60_000).catch(() => []);
      if (stale) return;
      clearTimeout(slowTimer);
      setSlow(false);
      setHits(found);
    };
    const timer = setTimeout(() => void search(), DEBOUNCE_MS);
    const slowTimer = setTimeout(() => {
      setSlow(true);
      setHits([]);
    }, SLOW_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
      setSlow(false);
    };
  }, [wanted]);

  return { hits, slow };
}
