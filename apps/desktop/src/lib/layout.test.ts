import { describe, expect, it } from "vitest";
import { clampSidebarWidth, readSidebarWidth, saveSidebarWidth, SIDEBAR_DEFAULT } from "./layout.ts";

describe("sidebar width", () => {
  it("clamps to 220..420", () => {
    expect(clampSidebarWidth(100)).toBe(220);
    expect(clampSidebarWidth(1000)).toBe(420);
    expect(clampSidebarWidth(300.4)).toBe(300);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT);
  });
  it("reads and saves through storage", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readSidebarWidth(storage)).toBe(SIDEBAR_DEFAULT);
    saveSidebarWidth(999, storage);
    expect(readSidebarWidth(storage)).toBe(420);
    data.set("yume.sidebarWidth", "garbage");
    expect(readSidebarWidth(storage)).toBe(SIDEBAR_DEFAULT);
    expect(readSidebarWidth(null)).toBe(SIDEBAR_DEFAULT);
  });
});
