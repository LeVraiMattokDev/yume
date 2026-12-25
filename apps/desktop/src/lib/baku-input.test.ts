import { describe, expect, it } from "vitest";
import { buttonOf, keyInput, modifiersOf, pointIn, slideOf } from "./baku-input.ts";

const key = (key: string, patch: Partial<Parameters<typeof keyInput>[0]> = {}) => ({ key, code: "", keyCode: 65, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...patch });

describe("pointIn", () => {
  const box = { left: 100, top: 50, width: 400, height: 200 };
  it("gives shares of the picture, kept inside it", () => {
    expect(pointIn(box, { clientX: 200, clientY: 100 })).toEqual({ x: 0.25, y: 0.25 });
    expect(pointIn(box, { clientX: 20, clientY: 900 })).toEqual({ x: 0, y: 1 });
    expect(pointIn({ ...box, width: 0 }, { clientX: 20, clientY: 100 }).x).toBe(0);
  });
});

it("keeps the page under the finger that slides", () => {
  const box = { left: 0, top: 100, width: 320, height: 200 };
  expect(slideOf(box, 1280, { clientX: 80, clientY: 250 }, { clientX: 90, clientY: 200 })).toEqual({ x: 0.28125, y: 0.5, dx: -40, dy: 200 });
});

it("names the buttons of the mouse", () => {
  expect([0, 1, 2, 3].map(buttonOf)).toEqual(["left", "middle", "right", "none"]);
});

describe("keyInput", () => {
  it("sends keys and shortcuts with their modifiers", () => {
    expect(keyInput(key("a", { code: "KeyA", ctrlKey: true, shiftKey: true }), "down")).toEqual({ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, modifiers: 10 });
    expect(modifiersOf(key("a", { altKey: true, metaKey: true }))).toBe(5);
  });
  it("types what AltGr writes, once", () => {
    const at = key("@", { ctrlKey: true, altKey: true, getModifierState: (m) => m === "AltGraph" });
    expect(keyInput(at, "down")).toEqual({ type: "text", text: "@" });
    expect(keyInput(at, "up")).toBeNull();
  });
  it("leaves dead keys, input methods and Paste to the text field", () => {
    expect(keyInput(key("Dead"), "down")).toBeNull();
    expect(keyInput(key("a", { isComposing: true }), "down")).toBeNull();
    expect(keyInput(key("a", { keyCode: 229 }), "down")).toBeNull();
    expect(keyInput(key("v", { ctrlKey: true }), "down")).toBeNull();
  });
});
