import type { DaemonInfo } from "@yume/protocol";
import { isTauri } from "./connection.ts";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/**
 * The native folder picker only makes sense when the daemon runs on this machine: reached on a
 * loopback address and started in local mode. A remote daemon behind an SSH tunnel also answers
 * on 127.0.0.1, but its mode says "remote". Unknown mode (not connected yet): no picker.
 */
export function canPickFolder(daemonUrl: string | undefined, mode: DaemonInfo["mode"] | undefined, tauri: boolean = isTauri()): boolean {
  if (!tauri || !daemonUrl || mode !== "local") return false;
  try {
    return LOOPBACK.has(new URL(daemonUrl).hostname);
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
