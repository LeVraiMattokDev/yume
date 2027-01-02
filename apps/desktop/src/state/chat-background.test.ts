import { afterEach, expect, it, vi } from "vitest";
import { THEMES } from "../lib/themes.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

async function load() {
  vi.resetModules();
  return import("./store.ts");
}

it("keeps the solid background by default and remembers live changes independently of the theme", async () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  const store = await load();
  expect(store.getState().chatBackground).toBe("solid");
  store.setChatBackground("sky");
  expect(data.get("yume.chatBackground")).toBe('"sky"');
  for (const { id } of THEMES) {
    store.setTheme(id);
    expect(store.getState()).toMatchObject({ theme: id, chatBackground: "sky" });
  }
  const restored = await load();
  expect(restored.getState().chatBackground).toBe("sky");
  restored.setChatBackground("solid");
  expect(restored.getState().chatBackground).toBe("solid");
  expect((await load()).getState().chatBackground).toBe("solid");
});

it.each(['"unknown"', "true", "{"])("falls back to solid for invalid storage %s", async (raw) => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === "yume.chatBackground" ? raw : null });
  expect((await load()).getState().chatBackground).toBe("solid");
});

it("still switches live when storage is blocked", async () => {
  const blocked = () => { throw new Error("Storage blocked"); };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const store = await load();
  expect(store.getState().chatBackground).toBe("solid");
  store.setChatBackground("sky");
  expect(store.getState().chatBackground).toBe("sky");
});
