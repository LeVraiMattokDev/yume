import { describe, expect, it } from "vitest";
import { validChord, watchable } from "./appshot.ts";

describe("AppShot chord", () => {
  it("needs two keys, or a function key alone", () => {
    expect(validChord(["ShiftLeft", "ShiftRight"])).toBe(true);
    expect(validChord(["ControlLeft", "KeyS"])).toBe(true);
    expect(validChord(["F9"])).toBe(true);
    expect(validChord(["KeyS"])).toBe(false);
    expect(validChord(["ShiftLeft"])).toBe(false);
    expect(validChord([])).toBe(false);
  });

  it("only keeps keys the desktop app can watch", () => {
    for (const code of ["ShiftLeft", "MetaRight", "KeyZ", "Digit0", "F12", "Space"]) expect(watchable(code)).toBe(true);
    for (const code of ["Escape", "F13", "Numpad1", "ArrowUp", "Shift"]) expect(watchable(code)).toBe(false);
  });
});
