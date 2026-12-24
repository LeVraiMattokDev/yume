import { useEffect, useState } from "react";
import type { ThreadUsage } from "@yume/protocol";
import { call, useApp } from "../state/store.ts";

/** Tokens and cost of a thread's finished turns, read again each time one ends. */
export function useThreadUsage(threadId: string): ThreadUsage | null {
  const last = useApp((s) => s.lastUsage[threadId]);
  const status = useApp((s) => s.threads.find((x) => x.id === threadId)?.status);
  const [usage, setUsage] = useState<ThreadUsage | null>(null);
  useEffect(() => {
    let live = true;
    call("threads.usage", { threadId }).then((u) => live && setUsage(u), () => {});
    return () => {
      live = false;
    };
  }, [threadId, status, last]);
  return usage;
}
