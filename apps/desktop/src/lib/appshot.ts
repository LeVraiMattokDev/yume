import { isTauri } from "./connection.ts";
import { preferences } from "./preferences.ts";

/**
 * AppShot: a picture of the whole screen, sent to the composer. The desktop app watches a key chord
 * (Left Shift + Right Shift by default) from any app; the command palette takes one from Yume.
 * Keys are `KeyboardEvent.code` names, as the Rust side expects them.
 */

export const DEFAULT_KEYS = ["ShiftLeft", "ShiftRight"];
const STORAGE_KEY = "yume.appshot.keys";

/** A picture is ready: AppShotHost plays the animation, then hands it to the composer. */
export const APPSHOT_EVENT = "yume:appshot";
/** An AppShot failed (detail: the reason): AppShotHost says so. */
export const APPSHOT_ERROR_EVENT = "yume:appshot-error";
/** Files for the composer on screen (the end of the AppShot animation). */
export const ATTACH_FILES_EVENT = "yume:attach-files";

/** Keys of the chord; empty: off. */
export function savedKeys(): string[] {
  try {
    const raw = preferences.getItem(STORAGE_KEY);
    const keys: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(keys) && keys.every((k) => typeof k === "string")) return keys;
  } catch {
    // Unreadable: the default.
  }
  return DEFAULT_KEYS;
}

/** Saves the chord and tells the desktop app. Resolves false when this machine cannot watch it (Wayland, browser). */
export async function setKeys(keys: string[]): Promise<boolean> {
  preferences.setItem(STORAGE_KEY, JSON.stringify(keys));
  return applyKeys(keys);
}

export async function applyKeys(keys: string[] = savedKeys()): Promise<boolean> {
  if (!isTauri()) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("appshot_set_keys", { keys });
}

/** A chord can't be typed by accident: two keys or more, or a function key alone. */
export function validChord(keys: string[]): boolean {
  return keys.length >= 2 || (keys.length === 1 && /^F([1-9]|1[0-2])$/.test(keys[0]!));
}

/** Codes the desktop app can watch. */
export function watchable(code: string): boolean {
  return /^(Shift|Control|Alt|Meta)(Left|Right)$|^Key[A-Z]$|^Digit[0-9]$|^F([1-9]|1[0-2])$|^Space$/.test(code);
}

function toFile(bytes: ArrayBuffer): File {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  return new File([bytes], `appshot-${stamp}.png`, { type: "image/png" });
}

function announce(file: File) {
  window.dispatchEvent(new CustomEvent<File>(APPSHOT_EVENT, { detail: file }));
}

/** Takes an AppShot now (Yume steps aside for the picture). */
export async function takeAppShot(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  announce(toFile(await invoke<ArrayBuffer>("appshot_capture")));
}

/** Desktop app: applies the saved chord and listens for pictures it takes. */
export async function startAppShot(onError: (message: string) => void): Promise<void> {
  if (!isTauri()) return;
  const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
  await applyKeys().catch(() => false);
  await listen("appshot", () => {
    invoke<ArrayBuffer>("appshot_take").then((bytes) => announce(toFile(bytes)), (e: unknown) => onError(String(e)));
  });
  await listen<string>("appshot-error", (e) => onError(e.payload));
}
