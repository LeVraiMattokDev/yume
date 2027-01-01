import { homedir, platform } from "node:os";
import { join } from "node:path";

/** Daemon data: `YUME_DATA_DIR`, otherwise `~/.yume` on every OS so the desktop app can find it. */
export function daemonDataDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return env.YUME_DATA_DIR || join(home, ".yume");
}

/** Linux XDG data home, used by the vault and other per-user files that are not the daemon store. */
export function xdgDataHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (platform() === "win32") return env.LOCALAPPDATA || join(home, "AppData", "Local");
  return env.XDG_DATA_HOME || join(home, ".local", "share");
}

export function xdgConfigHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (platform() === "win32") return env.APPDATA || join(home, "AppData", "Roaming");
  return env.XDG_CONFIG_HOME || join(home, ".config");
}

export function xdgCacheHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (platform() === "win32") return env.LOCALAPPDATA || join(home, "AppData", "Local");
  return env.XDG_CACHE_HOME || join(home, ".cache");
}
