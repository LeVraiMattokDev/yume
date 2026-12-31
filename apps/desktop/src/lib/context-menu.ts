/** What a cut needs from the page, injected so the logic runs in tests. */
export interface CutCommands {
  /** Writes to the system clipboard; rejects when it cannot. */
  copy: (text: string) => Promise<void>;
  /** `document.execCommand` on the restored selection. */
  exec: (command: "cut" | "delete") => boolean;
  /** Returns false if the user moved on while the clipboard was busy. */
  restore: () => boolean;
}

/**
 * Cut: the selection is deleted only once the clipboard holds it. When writing fails, the native cut
 * takes over, which copies and deletes together or does nothing: the text is never lost.
 */
export async function cutSelection(selected: string, cmd: CutCommands): Promise<boolean> {
  let copied = true;
  try {
    await cmd.copy(selected);
  } catch {
    copied = false;
  }
  if (!cmd.restore()) return false;
  return cmd.exec(copied ? "delete" : "cut");
}

/** "insertText" types the lines one after the other: a long log would freeze the window for seconds. */
const MAX_TYPED_LINES = 100;

/**
 * Paste, by `document.execCommand`: it keeps the undo history and notifies React like typing does.
 * A long text goes in at once as HTML, except its last line ends: the caret would stay before them, or they would be dropped.
 */
export function pasteText(text: string, exec: (command: "insertText" | "insertHTML", value: string) => void): void {
  const end = text.split("\n").length > MAX_TYPED_LINES ? text.trimEnd().length : 0;
  if (end) exec("insertHTML", text.slice(0, end).replaceAll("&", "&amp;").replaceAll("<", "&lt;"));
  if (end < text.length) exec("insertText", text.slice(end));
}

export interface MenuKeyState {
  /** A confirmation with real buttons is shown: they handle their own keys. */
  asking: boolean;
  /** Index of the highlighted entry among all entries, -1 when none. */
  active: number;
  /** Indexes of the entries that can run, in order. */
  enabled: number[];
}

export type MenuKeyAction =
  | { kind: "close"; refocus: boolean; consume: boolean }
  | { kind: "highlight"; index: number }
  | { kind: "run"; index: number }
  /** Swallowed: the open menu owns the keyboard, nothing reaches the field behind it. */
  | { kind: "swallow" }
  /** Tab inside a confirmation: the focus goes round its buttons, it never leaves the open menu. */
  | { kind: "cycle"; back: boolean }
  | { kind: "pass" };

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn"]);

/**
 * Keys while the menu is open. The field keeps the focus behind the menu (the selection stays visible),
 * so every key is handled here: Enter never sends a draft, Backspace never edits it.
 */
export function menuKeyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }, state: MenuKeyState): MenuKeyAction {
  if (e.key === "Escape") return { kind: "close", refocus: true, consume: true };
  if (state.asking) return e.key === "Tab" ? { kind: "cycle", back: Boolean(e.shiftKey) } : { kind: "pass" };
  // Modifiers alone, function keys, the Menu key: nothing typed into the field (Shift F10 opens a menu again).
  if (MODIFIERS.has(e.key) || /^F\d{1,2}$/.test(e.key) || e.key === "ContextMenu") return { kind: "pass" };
  const { enabled, active } = state;
  const at = enabled.indexOf(active);
  // Enter belongs to the menu whatever the modifiers: never a draft sent by mistake.
  if (e.key === "Enter") return at >= 0 ? { kind: "run", index: active } : { kind: "swallow" };
  // A shortcut (Ctrl C, Cmd V, ...) closes the menu and goes on as usual.
  if (e.ctrlKey || e.metaKey || e.altKey) return { kind: "close", refocus: false, consume: false };
  switch (e.key) {
    case "ArrowDown":
    case "ArrowUp": {
      if (!enabled.length) return { kind: "swallow" };
      const n = enabled.length;
      const down = e.key === "ArrowDown";
      const next = at < 0 ? (down ? 0 : n - 1) : down ? (at + 1) % n : (at - 1 + n) % n;
      return { kind: "highlight", index: enabled[next]! };
    }
    case "Home":
    case "End":
      return enabled.length ? { kind: "highlight", index: e.key === "Home" ? enabled[0]! : enabled[enabled.length - 1]! } : { kind: "swallow" };
    case " ":
      return at >= 0 ? { kind: "run", index: active } : { kind: "swallow" };
    case "Tab":
      return { kind: "close", refocus: true, consume: true };
    default:
      return { kind: "swallow" };
  }
}

/** Time after arming a two step entry during which clicks are ignored: a double click never confirms. */
export const ARM_GUARD_MS = 400;

export type Armed = { id: string; at: number } | null;

/**
 * A click on an entry that asks for confirmation. The first click arms it; a click on the armed entry
 * runs it, unless it comes within `guard` ms of arming (the second half of a double click).
 */
export function confirmStep(armed: Armed, id: string, now: number, guard = ARM_GUARD_MS): "arm" | "ignore" | "run" {
  if (!armed || armed.id !== id) return "arm";
  return now - armed.at < guard ? "ignore" : "run";
}

/** Whether a click on a confirmation shown at `shownAt` counts (not the tail of the click that showed it). */
export const clickCounts = (shownAt: number, now: number, guard = ARM_GUARD_MS) => now - shownAt >= guard;
