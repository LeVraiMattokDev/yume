import { describe, expect, it } from "vitest";
import { radioStep } from "./Segmented.tsx";

describe("radioStep", () => {
  const ids = ["a", "b", "c"];
  it("moves with arrows and wraps", () => {
    expect(radioStep("ArrowRight", ids, "a")).toBe("b");
    expect(radioStep("ArrowDown", ids, "c")).toBe("a");
    expect(radioStep("ArrowLeft", ids, "a")).toBe("c");
    expect(radioStep("ArrowUp", ids, "b")).toBe("a");
  });
  it("jumps to the ends and ignores other keys", () => {
    expect(radioStep("Home", ids, "c")).toBe("a");
    expect(radioStep("End", ids, "a")).toBe("c");
    expect(radioStep("Enter", ids, "a")).toBeNull();
    expect(radioStep("ArrowRight", [], "a")).toBeNull();
  });
});
