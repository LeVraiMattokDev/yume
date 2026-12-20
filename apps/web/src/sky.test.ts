import { describe, expect, it } from "vitest";
import { DEFAULT_SKY, isSky, readSky, SKIES, STORAGE_KEY, step, writeSky } from "./sky.ts";

const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
};

describe("skies", () => {
  it("lists the five skies of the app, day first", () => {
    expect(SKIES.map((s) => s.id)).toEqual(["day", "sunrise", "sunset", "dusk", "mist"]);
    expect(DEFAULT_SKY).toBe("day");
  });

  it("recognizes only known skies", () => {
    expect(isSky("dusk")).toBe(true);
    expect(isSky("night")).toBe(false);
    expect(isSky(null)).toBe(false);
  });
});

describe("remembered sky", () => {
  it("reads the stored choice", () => {
    expect(readSky(memory({ [STORAGE_KEY]: "mist" }))).toBe("mist");
  });

  it("falls back to day when nothing, something unknown or no storage is there", () => {
    expect(readSky(memory())).toBe("day");
    expect(readSky(memory({ [STORAGE_KEY]: "neon" }))).toBe("day");
    expect(readSky(undefined)).toBe("day");
  });

  it("falls back to day when storage throws (blocked cookies)", () => {
    const blocked = {
      getItem: () => {
        throw new Error("denied");
      },
    };
    expect(readSky(blocked)).toBe("day");
  });

  it("writes the choice, and ignores storage that refuses it", () => {
    const store = memory();
    writeSky(store, "sunset");
    expect(store.data.get(STORAGE_KEY)).toBe("sunset");
    const full = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => writeSky(full, "dusk")).not.toThrow();
  });
});

describe("arrow keys", () => {
  const ids = ["a", "b", "c"];
  it("moves and wraps around both ends", () => {
    expect(step(ids, "a", "ArrowRight")).toBe("b");
    expect(step(ids, "c", "ArrowRight")).toBe("a");
    expect(step(ids, "a", "ArrowLeft")).toBe("c");
    expect(step(ids, "b", "ArrowUp")).toBe("a");
    expect(step(ids, "b", "ArrowDown")).toBe("c");
  });

  it("jumps to the ends and ignores other keys", () => {
    expect(step(ids, "b", "Home")).toBe("a");
    expect(step(ids, "b", "End")).toBe("c");
    expect(step(ids, "b", "Enter")).toBeUndefined();
    expect(step(ids, "z", "ArrowRight")).toBeUndefined();
  });
});
