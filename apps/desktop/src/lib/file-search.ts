import { useEffect, useMemo, useState } from "react";
import type { FileEntry } from "@yume/protocol";
import { call, useApp } from "../state/store.ts";
import { fileQuery, startingFiles } from "./quick-open.ts";

const EMPTY: FileEntry[] = [];

interface Results {
  threadId: string;
  query: string;
  entries: FileEntry[];
  failed?: boolean;
}

/** Search only the open worktree. Editing a line suffix reuses the same results. */
export function useFileSearch(threadId: string | null, input: string) {
  const { query, line } = fileQuery(input);
  const [results, setResults] = useState<Results>();
  const git = useApp((s) => threadId && !query ? s.git[threadId] : undefined);
  const online = useApp((s) => s.connection.state === "open");
  useEffect(() => {
    if (!threadId || !online) {
      setResults(undefined);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const found = query
          ? await call("files.find", { threadId, query, mode: "open" })
          : (await call("files.list", { threadId, path: "" })).entries;
        // Older daemons can also return folders.
        if (active) setResults({ threadId, query, entries: found.filter((entry) => entry.kind === "file") });
      } catch {
        if (active) setResults({ threadId, query, entries: EMPTY, failed: true });
      }
    }, query ? 80 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [threadId, query, online]);
  const current = results?.threadId === threadId && results.query === query ? results : undefined;
  const entries = useMemo(() => {
    const files = current?.entries ?? EMPTY;
    return threadId && !query ? startingFiles(git, files) : files;
  }, [current, threadId, query, git]);
  return { entries, line, failed: !online || current?.failed, pending: online && !current };
}
