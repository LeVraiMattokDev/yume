import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../i18n/index.ts";
import { kbd } from "./kbd.ts";

describe("kbd", () => {
  afterEach(() => setLocale("en"));

  it("writes the keys as the reader's keyboard does", () => {
    expect(kbd("Mod+Shift+G", false)).toBe("Ctrl Shift G");
    setLocale("fr");
    expect([kbd("Mod+Shift+G", false), kbd("Enter", false), kbd("Esc", false)]).toEqual(["Ctrl Maj G", "Entrée", "Échap"]);
    setLocale("de");
    expect(kbd("Mod+N", false)).toBe("Strg N");
  });

  it("has symbols on macOS, whatever the language", () => {
    setLocale("fr");
    expect(kbd("Mod+Shift+Up", true)).toBe("⌘⇧↑");
  });
});
