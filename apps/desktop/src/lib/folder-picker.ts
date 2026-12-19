import { isTauri } from "./connection.ts";

/** The native folder picker only makes sense when the daemon runs on this machine. */
export function canPickFolder(daemonUrl: string | undefined): boolean {
  if (!isTauri() || !daemonUrl) return false;
  try {
    const host = new URL(daemonUrl).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

/** Opens the system folder picker; null when cancelled. */
export async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  // Only an absolute path is a useful starting point ("~/..." means nothing to the system dialog).
  const start = defaultPath && /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(defaultPath) ? defaultPath : undefined;
  const picked = await open({ directory: true, multiple: false, title, defaultPath: start });
  return typeof picked === "string" ? picked : null;
}
