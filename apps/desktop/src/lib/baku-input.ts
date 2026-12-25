import type { BakuInput } from "@yume/protocol";
import { isMac } from "./kbd.ts";

type Modified = { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

/** Modifier keys as the DevTools protocol counts them. */
export const modifiersOf = (e: Modified) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

const share = (at: number, start: number, length: number) => (length > 0 ? Math.min(1, Math.max(0, (at - start) / length)) : 0);

type Box = { left: number; top: number; width: number; height: number };
type Point = { clientX: number; clientY: number };

/** A point of the window as shares of the box that shows the screen. A drag may leave that box. */
export const pointIn = (box: Box, at: Point) => ({
  x: share(at.clientX, box.left, box.width),
  y: share(at.clientY, box.top, box.height),
});

/** A finger pulls the page along, a wheel pushes it. `width`: of the page, which the box shows much smaller on a phone. */
export function slideOf(box: Box, width: number, from: Point, to: Point) {
  const scale = width / box.width;
  return { ...pointIn(box, to), dx: (from.clientX - to.clientX) * scale, dy: (from.clientY - to.clientY) * scale };
}

export const buttonOf = (button: number) => (button === 0 ? "left" : button === 1 ? "middle" : button === 2 ? "right" : "none");

type Key = Modified & { key: string; code: string; keyCode: number; isComposing?: boolean; getModifierState?: (key: string) => boolean };

/** Characters typed with AltGr, or with Option on a Mac: a letter of the layout, not a shortcut. */
function typesWithAlt(e: Key): boolean {
  if ([...e.key].length !== 1) return false;
  return Boolean(e.getModifierState?.("AltGraph")) || (isMac && e.altKey && !e.ctrlKey && !e.metaKey);
}

/**
 * What a key press becomes in the Baku's browser. Null leaves it to the text field that catches the typing:
 * dead keys and input methods compose there, and Paste arrives there as text.
 */
export function keyInput(e: Key, action: "down" | "up"): BakuInput | null {
  if (e.isComposing || e.key === "Dead" || e.key === "Process" || e.key === "Unidentified" || e.keyCode === 229) return null;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v") return null;
  if (typesWithAlt(e)) return action === "down" ? { type: "text", text: e.key } : null;
  return { type: "key", action, key: e.key.slice(0, 32), code: e.code.slice(0, 32), keyCode: Math.min(255, e.keyCode), modifiers: modifiersOf(e) };
}
