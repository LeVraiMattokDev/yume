import { useEffect, useState } from "react";
import { isTauri } from "./connection.ts";

/** Desktop app updates, from the signed `latest.json` of the GitHub releases. */
export type UpdateState =
  | { kind: "none" }
  | { kind: "available"; version: string; install: () => Promise<void> }
  | { kind: "installing"; version: string; progress: number | null }
  | { kind: "failed"; version: string; error: string; install: () => Promise<void> };

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export function useAppUpdate(): UpdateState {
  const [state, setState] = useState<UpdateState>({ kind: "none" });

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let busy = false;

    const check = async () => {
      if (busy) return;
      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        // Rejects when the updater is not configured (local builds): no update to offer then.
        const update = await check();
        if (cancelled || !update) return;
        const version = update.version;
        const install = async () => {
          busy = true;
          let total = 0;
          let done = 0;
          setState({ kind: "installing", version, progress: null });
          try {
            // Download first, then stop the daemon only for the install itself.
            await update.download((event) => {
              if (event.event === "Started") total = event.data.contentLength ?? 0;
              if (event.event === "Progress") {
                done += event.data.chunkLength;
                if (total > 0) setState({ kind: "installing", version, progress: Math.min(1, done / total) });
              }
            });
            const { invoke } = await import("@tauri-apps/api/core");
            await invoke("stop_local_daemon");
            await update.install();
            const { relaunch } = await import("@tauri-apps/plugin-process");
            await relaunch();
          } catch (e) {
            busy = false;
            setState({ kind: "failed", version, error: e instanceof Error ? e.message : String(e), install });
          }
        };
        setState({ kind: "available", version, install });
      } catch {
        // Offline or not configured: try again later.
      }
    };

    void check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return state;
}
