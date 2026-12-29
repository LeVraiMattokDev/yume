import { describe, expect, it, vi } from "vitest";
import { recordPrompt, starProject, stopAsking } from "./github-star.ts";
import { openExternalChecked } from "./open-external.ts";

function device() {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
  const send = (version: string, n: number) => Array.from({ length: n }, () => recordPrompt(storage, version));
  return { storage, send };
}

describe("GitHub invitation", () => {
  it("counts across sessions and consumes the third prompt before dismissal", () => {
    const { send, storage } = device();
    expect(send("1.0.0", 2)).toEqual([false, false]);
    expect(recordPrompt({ ...storage }, "1.0.0")).toBe(true);
    expect(send("1.0.0", 3)).toEqual([false, false, false]);
  });

  it("starts over on upgrade, including a partial count, and ignores rollbacks", () => {
    const { send } = device();
    send("1.0.8", 2);
    expect(send("1.0.9", 4)).toEqual([false, false, true, false]);
    expect(send("1.0.8", 3)).toEqual([false, false, false]);
    expect(send("1.0.9", 3)).toEqual([false, false, false]);
    expect(send("1.0.10", 4)).toEqual([false, false, true, false]);
  });

  it("remembers a confirmed star or opt-out across updates", () => {
    const { send, storage } = device();
    send("1", 3);
    stopAsking(storage);
    expect(send("2", 4)).toEqual([false, false, false, false]);
  });

  it("does not open a browser on success", async () => {
    const open = vi.fn();
    expect(await starProject(async () => true, open)).toBe("success");
    expect(open).not.toHaveBeenCalled();
  });

  it("opens only the repository on CLI failure or RPC rejection", async () => {
    for (const star of [async () => false, async () => { throw new Error("offline"); }]) {
      const open = vi.fn();
      expect(await starProject(star, open)).toBe("browser");
      expect(open).toHaveBeenCalledExactlyOnceWith("https://github.com/LeVraiMattokDev/yume");
    }
  });

  it("reports failure when the browser blocks the popup without throwing", async () => {
    vi.stubGlobal("window", { open: () => null });
    try {
      expect(await starProject(async () => false, openExternalChecked)).toBe("failed");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
