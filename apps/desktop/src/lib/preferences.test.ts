import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("browser preferences", () => {
  it.each([true, false])("keeps changes in this window when writes fail (blocked reads: %s)", async (blocked) => {
    vi.stubGlobal("window", {});
    const fail = () => { throw new Error("Storage unavailable"); };
    vi.stubGlobal("localStorage", { getItem: blocked ? fail : () => "base", setItem: fail });
    const { savedModel, saveModel } = await import("./dictation.ts");
    const { setKeys, savedKeys } = await import("./appshot.ts");
    const { updateChannel } = await import("./updater.ts");
    expect(updateChannel("0.7.0")).toBe("stable");
    expect(savedModel()).toBe("base");
    saveModel("small");
    await setKeys(["F9"]);
    expect(savedModel()).toBe("small");
    expect(savedKeys()).toEqual(["F9"]);
  });

  it("uses saved preferences again once a write succeeds", async () => {
    const setItem = vi.fn().mockImplementationOnce(() => { throw new Error("Quota exceeded"); });
    vi.stubGlobal("localStorage", { getItem: () => "small", setItem });
    const { savedModel, saveModel } = await import("./dictation.ts");
    saveModel("base");
    expect(savedModel()).toBe("base");
    saveModel("small");
    expect(savedModel()).toBe("small");
  });

  it.each([{ url: 42, token: 5 }, { url: "not an address", token: "t" }, { url: "wss://example.test/ws", token: {} }])("ignores an unusable saved connection", async (saved) => {
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(saved) });
    const { loadSavedConnection } = await import("./connection.ts");
    expect(loadSavedConnection()).toBeNull();
  });

  it("keeps a valid saved remote computer", async () => {
    const saved = { url: "wss://example.test/ws", token: "key" };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(saved) });
    const { loadSavedConnection } = await import("./connection.ts");
    expect(loadSavedConnection()).toEqual(saved);
  });
});
