import { describe, expect, it } from "vitest";
import { queuedReadWanted } from "./use-live.ts";

describe("queuedReadWanted", () => {
  it("starts a queued read only while the window is still allowed to ask", () => {
    expect(queuedReadWanted(true, true)).toBe(true);
    expect(queuedReadWanted(false, true)).toBe(false);
    expect(queuedReadWanted(true, false)).toBe(false);
    expect(queuedReadWanted(false, false)).toBe(false);
  });
});
