/** Modifier bits of the DevTools protocol. */
const ALT = 1;
const CONTROL = 2;
const META = 4;
export const SHIFT = 8;

export interface KeyStroke {
  key: string;
  code: string;
  keyCode: number;
  /** Text the key types, when it types one. */
  text?: string;
  modifiers: number;
}

const NAMED: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

const ALIASES: Record<string, string> = { esc: "escape", return: "enter", del: "delete", up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright" };
const MODIFIERS: Record<string, number> = { ctrl: CONTROL, control: CONTROL, alt: ALT, option: ALT, shift: SHIFT, meta: META, cmd: META, command: META };

/** Reads "Enter", "ctrl+a", "Shift+Tab". Null when it names no key. */
export function parseKeys(combo: string): KeyStroke | null {
  const parts = combo.trim().split("+").map((p) => p.trim());
  const name = parts.pop() ?? "";
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part.toLowerCase()];
    if (!bit) return null;
    modifiers |= bit;
  }
  // A shortcut types nothing: only a bare key does.
  const types = (modifiers & ~SHIFT) === 0;
  const lower = name.toLowerCase();
  const named = NAMED[ALIASES[lower] ?? lower];
  if (named) return { ...named, text: types ? named.text : undefined, modifiers };
  if ([...name].length !== 1) return null;
  const upper = name.toUpperCase();
  const code = /[A-Z]/.test(upper) ? `Key${upper}` : /\d/.test(name) ? `Digit${name}` : "";
  return { key: name, code, keyCode: code ? upper.charCodeAt(0) : 0, text: types ? name : undefined, modifiers };
}
