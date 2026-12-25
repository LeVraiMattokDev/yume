import { getT } from "../i18n/index.ts";

/**
 * Keyboard shortcut labels, one format everywhere: "Ctrl N", "Ctrl Shift G" on Windows and Linux (with
 * the names the keys have in the reader's language), "⌘N", "⌘⇧G" on macOS.
 * Write combos as "Mod+Shift+G" (Mod is Ctrl, or Cmd on macOS).
 */
export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
export const isWindows = typeof navigator !== "undefined" && /^win/i.test(navigator.platform);

const MAC: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↩", Up: "↑", Down: "↓" };

function pcKeys(): Record<string, string> {
  const { ctrl, shift, enter, esc } = getT().keys;
  return { Mod: ctrl, Ctrl: ctrl, Shift: shift, Enter: enter, Esc: esc, Up: "↑", Down: "↓" };
}

export function kbd(combo: string, mac = isMac): string {
  const names = mac ? MAC : pcKeys();
  return combo
    .split("+")
    .map((k) => names[k] ?? k)
    .join(mac ? "" : " ");
}

/** Whether the event carries the platform's main modifier (Ctrl, or Cmd on macOS). */
export const hasMod = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey;
