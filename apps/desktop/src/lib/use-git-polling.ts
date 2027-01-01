import { useEffect } from "react";
import { refreshGit } from "../state/store.ts";

/** Reads the changes of a thread now, then every `ms` while the app is on screen. Edits of the agent come as events on top. */
export function useGitPolling(threadId: string, ms: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshGit(threadId);
    };
    refresh();
    const timer = setInterval(refresh, ms);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [threadId, ms, enabled]);
}
