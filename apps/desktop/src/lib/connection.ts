import type { ConnectionTarget } from "./daemon-client.ts";

const STORAGE_KEY = "yume.connection";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

/** Last automatic daemon launch error (Tauri app), shown by the connect screen. */
export let lastLaunchError: string | null = null;

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * Finds the daemon to reach, in priority order:
 * 1. Connection saved by the user (remote daemon, or custom local one).
 * 2. Tauri app: the Rust shell reuses the local daemon (~/.yume/daemon.json) or starts it if it does not answer.
 * 3. Browser dev: the Vite server serves that same file.
 * The app served to a phone only has the connection saved when it was paired.
 * With `start` off, the Rust shell only says where the local daemon was last seen.
 */
export async function resolveConnection(start = true): Promise<ConnectionTarget | null> {
  const saved = loadSavedConnection();
  if (saved) return saved;

  if (isTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const info = await invoke<ConnectionTarget | null>(start ? "ensure_local_daemon" : "local_daemon_info");
      if (info?.url && info.token) return info;
    } catch (err) {
      // Daemon missing or unreachable: the connect screen takes over (and shows why).
      lastLaunchError = String(err);
    }
    return null;
  }

  // Only the Vite server answers this; the app served by the daemon is paired instead.
  if (!import.meta.env.DEV) return null;

  try {
    const res = await fetch("/__yume/daemon.json", { cache: "no-store" });
    if (res.ok) {
      const info = (await res.json()) as Partial<ConnectionTarget>;
      if (info.url && info.token) return { url: info.url, token: info.token };
    }
  } catch {
    // no dev server
  }
  return null;
}

export function loadSavedConnection(): ConnectionTarget | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ConnectionTarget> | null;
    if (typeof v?.url !== "string" || typeof v.token !== "string" || !v.token.trim()) return null;
    const url = new URL(v.url);
    if (!["ws:", "wss:", "http:", "https:"].includes(url.protocol) || url.hash) return null;
    return { url: v.url, token: v.token };
  } catch {
    return null;
  }
}

export function saveConnection(target: ConnectionTarget | null) {
  try {
    if (target) localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage unavailable: the connection stays valid for this session
  }
}
