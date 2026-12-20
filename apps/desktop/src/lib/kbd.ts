/**
 * Keyboard shortcut labels, one format everywhere: "Ctrl N", "Ctrl Shift G" on Windows and Linux,
 * "⌘N", "⌘⇧G" on macOS. Write combos as "Mod+Shift+G" (Mod is Ctrl, or Cmd on macOS).
 */
export const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);

const MAC: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↩", Up: "↑", Down: "↓" };
const PC: Record<string, string> = { Mod: "Ctrl", Up: "↑", Down: "↓" };

export function kbd(combo: string, mac = isMac): string {
  const parts = combo.split("+").map((k) => (mac ? (MAC[k] ?? k) : (PC[k] ?? k)));
  return mac ? parts.join("") : parts.join(" ");
}

/** Whether the event carries the platform's main modifier (Ctrl, or Cmd on macOS). */
export const hasMod = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey;
