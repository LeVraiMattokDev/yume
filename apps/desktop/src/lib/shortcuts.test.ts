import { describe, expect, it } from "vitest";
import { kbd } from "./kbd.ts";
import { escapeStopsAgent, groupedShortcuts, isTypingTarget, pickThread, SHORTCUTS } from "./shortcuts.ts";

const el = (tagName: string, inside: string[] = []) => ({ tagName, closest: (sel: string) => (inside.includes(sel) ? {} : null) });

describe("escapeStopsAgent", () => {
  const body = el("BODY");
  it("stops from the page or the message box", () => {
    expect(escapeStopsAgent(body, body)).toBe(true);
    expect(escapeStopsAgent(null, body)).toBe(true);
    expect(escapeStopsAgent(el("TEXTAREA"), body)).toBe(true);
  });
  it("leaves Escape to other fields, the terminal and dialogs", () => {
    expect(escapeStopsAgent(el("INPUT"), body)).toBe(false);
    expect(escapeStopsAgent(el("BUTTON"), body)).toBe(false);
    expect(escapeStopsAgent(el("TEXTAREA", [".xterm"]), body)).toBe(false);
    expect(escapeStopsAgent(el("TEXTAREA", ['[role="dialog"]']), body)).toBe(false);
  });
});

describe("isTypingTarget", () => {
  it("knows fields", () => {
    expect(isTypingTarget(el("input"))).toBe(true);
    expect(isTypingTarget(el("TEXTAREA"))).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget(el("BUTTON"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("thread switching", () => {
  it("steps with wrap around and picks by position", () => {
    const list = [{ id: "a" }, { id: "c" }];
    expect(pickThread(list, "a", { step: 1 })?.id).toBe("c");
    expect(pickThread(list, "c", { step: 1 })?.id).toBe("a");
    expect(pickThread(list, "a", { step: -1 })?.id).toBe("c");
    expect(pickThread(list, null, { step: 1 })?.id).toBe("a");
    expect(pickThread(list, null, { step: -1 })?.id).toBe("c");
    expect(pickThread(list, "a", { index: 2 })?.id).toBe("c");
    expect(pickThread(list, "a", { index: 9 })).toBeNull();
    expect(pickThread([], null, { step: 1 })).toBeNull();
  });
});

describe("shortcut list", () => {
  it("has unique ids, every group used, labels that render", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = SHORTCUTS.flatMap((s) => s.keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(groupedShortcuts().map((g) => g.group)).toEqual(["general", "threads", "composer", "tools"]);
    expect(kbd("Mod+1…9", false)).toBe("Ctrl 1…9");
    expect(kbd("Mod+/", true)).toBe("⌘/");
  });
});
