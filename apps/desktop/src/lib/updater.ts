import { useSyncExternalStore } from "react";
import { isTauri } from "./connection.ts";

/**
 * Desktop app updates, from the signed `latest.json` of the GitHub releases.
 * Shared state: the sidebar button shows an available update, Settings can check on demand.
 */
export type UpdateState =
  | { kind: "idle" }
  /** Browser, or a local build without the updater. */
  | { kind: "unsupported" }
  | { kind: "checking" }
  | { kind: "current"; checkedAt: number }
  | { kind: "error"; error: string }
  | { kind: "available"; version: string }
  | { kind: "installing"; version: string; progress: number | null }
  | { kind: "failed"; version: string; error: string };

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

type PendingUpdate = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

let state: UpdateState = isTauri() ? { kind: "idle" } : { kind: "unsupported" };
let pending: PendingUpdate = null;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  for (const l of listeners) l();
}

export function useAppUpdate(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Looks for a new version. Never interrupts a download in progress. */
export async function checkForUpdates(): Promise<void> {
  if (state.kind === "unsupported" || state.kind === "checking" || state.kind === "installing") return;
  if (state.kind === "available") return;
  set({ kind: "checking" });
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    pending = await check();
    set(pending ? { kind: "available", version: pending.version } : { kind: "current", checkedAt: Date.now() });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    // Local builds have no updater configured: nothing to offer, not an error.
    set(/not (found|allowed)|plugin|updater/i.test(error) && !/network|fetch|dns|timed?\s?out/i.test(error) ? { kind: "unsupported" } : { kind: "error", error });
  }
}

/** Downloads, stops the local daemon so Windows can replace its files, installs and relaunches. */
export async function installUpdate(): Promise<void> {
  const update = pending;
  if (!update || state.kind === "installing") return;
  const version = update.version;
  let total = 0;
  let done = 0;
  set({ kind: "installing", version, progress: null });
  try {
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") {
        done += event.data.chunkLength;
        if (total > 0) set({ kind: "installing", version, progress: Math.min(1, done / total) });
      }
    });
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("stop_local_daemon");
    await update.install();
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    set({ kind: "failed", version, error: e instanceof Error ? e.message : String(e) });
  }
}

let started = false;
/** Checks at startup, then every 6 hours. */
export function startUpdateChecks() {
  if (started || state.kind === "unsupported") return;
  started = true;
  void checkForUpdates();
  setInterval(() => {
    if (state.kind !== "available" && state.kind !== "installing" && state.kind !== "failed") void checkForUpdates();
  }, CHECK_EVERY_MS);
}
