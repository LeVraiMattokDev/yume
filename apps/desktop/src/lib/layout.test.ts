import { describe, expect, it } from "vitest";
import { clampSidebarWidth, readSidebarWidth, readToolsWidth, saveSidebarWidth, saveToolsWidth, SIDEBAR_DEFAULT, SIDEBAR_RAIL, sidebarLimit, TOOLS_DEFAULT, toolsLimit } from "./layout.ts";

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

  it("uses the default when the browser blocks storage reads", () => {
    expect(readSidebarWidth({ getItem() { throw new Error("Storage blocked"); } })).toBe(SIDEBAR_DEFAULT);
  });
});

describe("tools width", () => {
  it("comes back as it was left, and as the default when nothing usable was saved", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readToolsWidth(storage)).toBe(TOOLS_DEFAULT);
    saveToolsWidth(512, storage);
    expect(readToolsWidth(storage)).toBe(512);
    for (const bad of ["garbage", "0", "-40"]) {
      data.set("yume.toolsWidth", bad);
      expect(readToolsWidth(storage)).toBe(TOOLS_DEFAULT);
    }
    expect(readToolsWidth({ getItem() { throw new Error("Storage blocked"); } })).toBe(TOOLS_DEFAULT);
  });
});

describe("a conversation beside the tools", () => {
  it("uses the current sidebar width when making room for the conversation", () => {
    expect(toolsLimit(1366 - 420)).toBe(506);
    expect(toolsLimit(1366 - 220)).toBe(706);
    expect(sidebarLimit(900, true)).toBe(264);
    expect(sidebarLimit(900, false)).toBe(420);
  });

  it("leaves room for a 256 px composer and a compact rail on narrow desktops", () => {
    expect(sidebarLimit(855, true)).toBe(0);
    expect(sidebarLimit(856, true)).toBe(220);
    for (const width of [768, 855, 856, 900, 1024, 1056, 1366, 1500]) {
      const sidebar = sidebarLimit(width, true) || SIDEBAR_RAIL;
      const tools = toolsLimit(width - sidebar);
      expect(tools).toBeGreaterThanOrEqual(320);
      expect(width - sidebar - tools - 60).toBeGreaterThanOrEqual(256);
    }
  });
});
