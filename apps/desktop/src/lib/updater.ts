import { useSyncExternalStore } from "react";
import { isTauri } from "./connection.ts";
import { preferences } from "./preferences.ts";

/**
 * Desktop app updates, from the signed `latest.json` of the GitHub releases.
 * Shared state: the sidebar button shows an available update, Settings can check on demand.
 */
export type UpdateState =
  | { kind: "idle" }
  /** Browser, or a local build without the updater plugin. */
  | { kind: "unsupported" }
  | { kind: "checking" }
  | { kind: "current"; checkedAt: number }
  | { kind: "error"; error: string }
  | { kind: "available"; version: string }
  /** download: fetching the installer (progress known once the size is); install: running it; restart: relaunching. */
  | { kind: "installing"; version: string; phase: "download" | "install" | "restart"; progress: number | null }
  | { kind: "failed"; version: string; error: string };

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const CHANNEL_KEY = "yume.updateChannel";
type Channel = "stable" | "nightly";
export function updateChannel(version = __APP_VERSION__): Channel {
  const saved = preferences.getItem(CHANNEL_KEY);
  if (saved === "stable" || saved === "nightly") return saved;
  return version.includes("-nightly.") ? "nightly" : "stable";
}

export function selectChannel(channel: Channel) {
  if (channel === updateChannel() || state.kind === "installing" || state.kind === "checking" || state.kind === "unsupported") return;
  preferences.setItem(CHANNEL_KEY, channel);
  void pending?.close().catch(() => {});
  pending = null;
  set({ kind: "idle" });
  return checkForUpdates();
}

type PendingUpdate = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

let state: UpdateState = isTauri() ? { kind: "idle" } : { kind: "unsupported" };
let pending: PendingUpdate = null;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  for (const l of listeners) l();
}

export const getUpdateState = (): UpdateState => state;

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
export async function checkForUpdates(refresh = false): Promise<void> {
  if (state.kind === "unsupported" || state.kind === "checking" || state.kind === "installing") return;
  if (state.kind === "available" && !refresh) return;
  const previous = pending;
  pending = null;
  set({ kind: "checking" });
  try {
    const { check, Update } = await import("@tauri-apps/plugin-updater");
    if (updateChannel() === "nightly") {
      const { invoke } = await import("@tauri-apps/api/core");
      const metadata = await invoke<ConstructorParameters<typeof Update>[0] | null>("check_nightly");
      pending = metadata ? new Update(metadata) : null;
    } else {
      pending = await check();
    }
    void previous?.close().catch(() => {});
    set(pending ? { kind: "available", version: pending.version } : { kind: "current", checkedAt: Date.now() });
  } catch (e) {
    if (refresh && previous) {
      pending = previous;
      set({ kind: "available", version: previous.version });
      return;
    }
    const error = errorText(e);
    // A local build registers no updater: nothing to offer. Anything else is a real failure,
    // shown as is and retried from Settings (or at the next periodic check).
    set(isMissingUpdater(error) ? { kind: "unsupported" } : { kind: "error", error });
  }
}

/**
 * Whether the error only says this build has no updater, as Tauri words it: the plugin is not
 * registered at runtime ("plugin updater not found"), or unknown to the permission system
 * ("updater.check not allowed. Plugin not found", "Command plugin:updater|check not found").
 * A failed download, a bad latest.json or a network error is never one of these.
 */
export function isMissingUpdater(error: string): boolean {
  const text = error.trim();
  return (
    /^plugin updater not found$/i.test(text) ||
    /^updater\.[\w-]+ not allowed\. (plugin|command) not found$/i.test(text) ||
    /^command plugin:updater\|[\w-]+ not found$/i.test(text)
  );
}

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return String(e);
  }
}

/** Downloads, stops the local daemon so Windows can replace its files, installs and relaunches. */
export async function installUpdate(): Promise<void> {
  const update = pending;
  if (!update || state.kind === "installing") return;
  const version = update.version;
  let total = 0;
  let done = 0;
  set({ kind: "installing", version, phase: "download", progress: null });
  try {
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") {
        done += event.data.chunkLength;
        if (total > 0) set({ kind: "installing", version, phase: "download", progress: Math.min(1, done / total) });
      }
    });
    set({ kind: "installing", version, phase: "install", progress: 1 });
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("stop_local_daemon");
    await update.install();
    set({ kind: "installing", version, phase: "restart", progress: 1 });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    set({ kind: "failed", version, error: errorText(e) });
  }
}

/** "Later" on the sidebar card: hides it until a newer version shows up. Settings still offers it. */
let dismissed: string | null = null;
const dismissListeners = new Set<() => void>();

export function dismissUpdate(version: string) {
  dismissed = version;
  for (const l of dismissListeners) l();
}

export function useDismissedUpdate(): string | null {
  return useSyncExternalStore(
    (l) => {
      dismissListeners.add(l);
      return () => dismissListeners.delete(l);
    },
    () => dismissed,
  );
}

let started = false;
/** Stable checks every six hours. Nightly also refreshes a pending offer. */
export function startUpdateChecks() {
  if (started || state.kind === "unsupported") return;
  started = true;
  void checkForUpdates();
  let lastStable = Date.now();
  setInterval(() => {
    if (state.kind === "failed") return;
    if (updateChannel() === "nightly") void checkForUpdates(true);
    else if (Date.now() - lastStable >= CHECK_EVERY_MS) {
      lastStable = Date.now();
      void checkForUpdates();
    }
  }, 5 * 60 * 1000);
}

// Dev builds: UI checks and screenshots drive the update card and veil without a real release.
if (import.meta.env.DEV) (globalThis as { __yumeSetUpdate?: typeof set }).__yumeSetUpdate = set;
