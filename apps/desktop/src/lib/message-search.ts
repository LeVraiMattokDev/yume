import { useEffect, useMemo, useState } from "react";
import type { MessageHit } from "@yume/protocol";
import { searchTerms, searchText } from "./palette.ts";

/** One letter is in every message: only the titles are searched then. */
export const MIN_SEARCH = 2;
const DEBOUNCE_MS = 150;
const SLOW_MS = 500;
const NO_HITS: MessageHit[] = [];

type Search = (method: "threads.search", params: { query: string }, timeoutMs: number) => Promise<MessageHit[]>;

/** Both apps discard old results on every connection change, even if they stay on the same thread list. */
export function useMessageSearch(query: string, connection: { state: string }, call: Search) {
  const { term } = searchTerms(query);
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ connection, term, attempt }), [connection, term, attempt]);
  const enabled = connection.state === "open" && searchText(term).length >= MIN_SEARCH;
  const [result, setResult] = useState<{ request: typeof request; hits?: MessageHit[]; failed?: boolean }>();
  const current = result?.request === request ? result : undefined;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const slow = setTimeout(() => {
      if (active) setResult({ request });
    }, SLOW_MS);
    const timer = setTimeout(async () => {
      try {
        const hits = await call("threads.search", { query: request.term }, 60_000);
        if (active) setResult({ request, hits });
      } catch {
        if (active) setResult({ request, hits: NO_HITS, failed: true });
      } finally {
        clearTimeout(slow);
      }
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(slow);
    };
  }, [enabled, request, call]);

  return {
    hits: current?.hits ?? NO_HITS,
    pending: enabled && !current?.hits,
    slow: Boolean(current && !current.hits),
    failed: current?.failed,
    retry: () => setAttempt((n) => n + 1),
  };
}
