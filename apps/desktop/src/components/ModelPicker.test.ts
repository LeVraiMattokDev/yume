import { describe, expect, it } from "vitest";
import { aimsAt } from "./ModelPicker.tsx";

const pane = { left: 200, top: 0, bottom: 300 };

describe("aimsAt", () => {
  it("is true when the pointer heads right, toward the models column", () => {
    expect(aimsAt({ x: 100, y: 50 }, { x: 110, y: 58 }, pane)).toBe(true);
    expect(aimsAt({ x: 100, y: 250 }, { x: 110, y: 240 }, pane)).toBe(true);
  });
  it("is false when the pointer moves left, straight down, or steeply out of the triangle", () => {
    expect(aimsAt({ x: 110, y: 50 }, { x: 100, y: 50 }, pane)).toBe(false);
    expect(aimsAt({ x: 100, y: 50 }, { x: 100, y: 80 }, pane)).toBe(false);
    expect(aimsAt({ x: 100, y: 50 }, { x: 101, y: 90 }, pane)).toBe(false);
  });
  it("is false once the pointer is already over the models", () => {
    expect(aimsAt({ x: 190, y: 50 }, { x: 205, y: 50 }, pane)).toBe(false);
  });
});
