import { hasMod, isMac } from "./kbd.ts";

/**
 * Every keyboard shortcut of the app, in one list: the "?" overlay and the Settings page render it,
 * so a new shortcut only needs a line here (and its label in `t.shortcuts.items`).
 * Combos use the `kbd()` format: "Mod+Shift+G", where Mod is Ctrl (Cmd on macOS).
 */
export type ShortcutGroup = "general" | "threads" | "composer" | "tools" | "terminal";

export type ShortcutId =
  | "newThread"
  | "toggleSidebar"
  | "search"
  | "focusComposer"
  | "bakus"
  | "settings"
  | "shortcuts"
  | "threadN"
  | "prevThread"
  | "nextThread"
  | "stop"
  | "send"
  | "newline"
  | "queue"
  | "stash"
  | "tools"
  | "overview"
  | "quickOpen"
  | "files"
  | "browser"
  | "changes"
  | "nextChange"
  | "prevChange"
  | "artifacts"
  | "terminal"
  | "terminalSelect"
  | "terminalBounds"
  | "terminalTabs"
  | "find"
  | "archive"
  | "rename";

export interface Shortcut {
  id: ShortcutId;
  group: ShortcutGroup;
  /** Alternatives, each one a combo for `kbd()`. */
  keys: string[];
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: "newThread", group: "general", keys: ["Mod+N"] },
  { id: "search", group: "general", keys: ["Mod+K"] },
  { id: "toggleSidebar", group: "general", keys: ["Mod+B"] },
  { id: "focusComposer", group: "general", keys: ["Mod+L"] },
  { id: "bakus", group: "general", keys: ["Mod+Shift+D"] },
  { id: "settings", group: "general", keys: ["Mod+,"] },
  { id: "shortcuts", group: "general", keys: ["Mod+/", "?"] },
  { id: "threadN", group: "threads", keys: ["Mod+1…9"] },
  { id: "prevThread", group: "threads", keys: ["Alt+Up"] },
  { id: "nextThread", group: "threads", keys: ["Alt+Down"] },
  { id: "stop", group: "threads", keys: ["Esc"] },
  { id: "find", group: "threads", keys: ["Mod+F"] },
  { id: "rename", group: "threads", keys: ["F2"] },
  { id: "archive", group: "threads", keys: ["Mod+Shift+A"] },
  { id: "send", group: "composer", keys: ["Enter"] },
  { id: "newline", group: "composer", keys: ["Shift+Enter"] },
  { id: "queue", group: "composer", keys: ["Mod+Enter"] },
  { id: "stash", group: "composer", keys: ["Mod+S"] },
  { id: "quickOpen", group: "tools", keys: ["Mod+P"] },
  { id: "tools", group: "tools", keys: ["Mod+Alt+B"] },
  { id: "overview", group: "tools", keys: ["Mod+Shift+O"] },
  { id: "files", group: "tools", keys: ["Mod+Shift+E"] },
  { id: "browser", group: "tools", keys: ["Mod+Shift+B"] },
  { id: "changes", group: "tools", keys: ["Mod+Shift+G"] },
  { id: "nextChange", group: "tools", keys: ["F7"] },
  { id: "prevChange", group: "tools", keys: ["Shift+F7"] },
  { id: "artifacts", group: "tools", keys: ["Mod+Shift+P"] },
  { id: "terminal", group: "tools", keys: ["Ctrl+`"] },
  { id: "terminalSelect", group: "terminal", keys: [isMac ? "Mod+A" : "Ctrl+Shift+A"] },
  { id: "terminalBounds", group: "terminal", keys: ["Mod+Shift+Home/End"] },
  { id: "terminalTabs", group: "terminal", keys: [isMac ? "Mod+Shift+[/]" : "Ctrl+Alt+[/]"] },
];

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ["general", "threads", "composer", "tools", "terminal"];

/** Sending to an idle agent always starts a turn. Only a running turn can be steered. */
export function enterDelivery(running: boolean, enterQueues: boolean, event: Parameters<typeof hasMod>[0]) {
  const queue = hasMod(event) ? !enterQueues : enterQueues;
  return running && !queue ? "steer" : "auto";
}

export function turnKeys(enterQueues: boolean) {
  return enterQueues ? { queue: "Enter", steer: "Mod+Enter" } : { queue: "Mod+Enter", steer: "Enter" };
}

/** Shortcuts grouped for display, in list order. */
export function groupedShortcuts(list: readonly Shortcut[] = SHORTCUTS): { group: ShortcutGroup; items: Shortcut[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({ group, items: list.filter((s) => s.group === group) })).filter((g) => g.items.length > 0);
}

/** Window event the composer listens to (Mod+L): it focuses its message box. */
export const FOCUS_COMPOSER_EVENT = "yume:focus-composer";

type FocusLike = { tagName: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null;

/** A field where letters and Escape belong to the user's typing (input, textarea, editable). */
export function isTypingTarget(el: FocusLike): boolean {
  if (!el) return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

/** Whether an input method takes the key, to write or confirm a word. Safari calls the word done before the Enter that confirms it: the code tells. */
export const isComposing = (e: { isComposing: boolean; keyCode: number }): boolean => e.isComposing || e.keyCode === 229;

/** Only while the shell has focus. Leave readline's Ctrl+A, AltGr and input methods alone. */
export function terminalShortcut(e: KeyboardEvent, mac = isMac) {
  if (isComposing(e) || e.getModifierState("AltGraph")) return;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return;
  if (!e.altKey && e.shiftKey === !mac && e.key.toLowerCase() === "a") return "all";
  if (e.shiftKey && !e.altKey) {
    if (e.key === "Home") return "start";
    if (e.key === "End") return "end";
  }
  // On non-US keyboards, AltGr plus a digit can produce the same character.
  const switchTab = mac ? e.shiftKey && !e.altKey : e.altKey && !e.shiftKey;
  if (!switchTab) return;
  if (e.code === "BracketLeft" && (e.key === "[" || (mac && e.key === "{"))) return "previous";
  if (e.code === "BracketRight" && (e.key === "]" || (mac && e.key === "}"))) return "next";
}

/**
 * Whether Escape may stop the running agent: only with the focus on nothing in particular (the
 * page itself) or in the message box. Every other field keeps Escape for itself (search, rename,
 * address bar), and so does the terminal (its xterm textarea).
 */
export function escapeStopsAgent(el: FocusLike, body: unknown): boolean {
  if (!el || el === body || el.tagName.toUpperCase() === "BODY") return true;
  if (el.tagName.toUpperCase() !== "TEXTAREA") return false;
  return Boolean(el.closest?.("[data-composer]")) && !el.closest?.('[role="dialog"]');
}

/**
 * Whether a key pressed outside of any field is meant for the message box: a letter, or a paste.
 * What opens over the page keeps its own, and Y and N answer the approval card that has the focus.
 */
export function goesToComposer(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }, focused: FocusLike): boolean {
  if (e.altKey || isTypingTarget(focused) || focused?.closest?.('[role="dialog"], [role="menu"]')) return false;
  if (hasMod(e)) return e.key.toLowerCase() === "v";
  if (/^[yn]$/i.test(e.key) && focused?.closest?.("[data-approval-pending]")) return false;
  return e.key.length === 1 && e.key !== " ";
}

/** Thread to open for a step (-1 up, +1 down, wraps around) or a 1 based position (Mod+1..9). */
export function pickThread<T extends { id: string }>(list: readonly T[], current: string | null, move: { step: 1 | -1 } | { index: number }): T | null {
  if (list.length === 0) return null;
  if ("index" in move) return list[move.index - 1] ?? null;
  const i = list.findIndex((t) => t.id === current);
  if (i < 0) return move.step > 0 ? list[0]! : list[list.length - 1]!;
  return list[(i + move.step + list.length) % list.length]!;
}
