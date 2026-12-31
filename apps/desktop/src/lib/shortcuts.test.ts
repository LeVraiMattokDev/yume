import { describe, expect, it } from "vitest";
import { kbd } from "./kbd.ts";
import { enterDelivery, escapeStopsAgent, goesToComposer, groupedShortcuts, isComposing, isTypingTarget, pickThread, SHORTCUTS, terminalShortcut, turnKeys } from "./shortcuts.ts";

const el = (tagName: string, inside: string[] = []) => ({ tagName, closest: (sel: string) => (inside.includes(sel) ? {} : null) });

describe("escapeStopsAgent", () => {
  const body = el("BODY");
  it("stops from the page or the message box", () => {
    expect(escapeStopsAgent(body, body)).toBe(true);
    expect(escapeStopsAgent(null, body)).toBe(true);
    expect(escapeStopsAgent(el("TEXTAREA", ["[data-composer]"]), body)).toBe(true);
  });
  it("leaves Escape to other fields, the terminal and dialogs", () => {
    expect(escapeStopsAgent(el("INPUT"), body)).toBe(false);
    expect(escapeStopsAgent(el("BUTTON"), body)).toBe(false);
    expect(escapeStopsAgent(el("TEXTAREA", [".xterm"]), body)).toBe(false);
    expect(escapeStopsAgent(el("TEXTAREA"), body)).toBe(false);
    expect(escapeStopsAgent(el("TEXTAREA", ["[data-composer]", '[role="dialog"]']), body)).toBe(false);
  });
});

describe("goesToComposer", () => {
  const press = (key: string, mods: { ctrlKey?: boolean; altKey?: boolean } = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  it("takes letters and pastes from the page and its buttons", () => {
    for (const focused of [null, el("BODY"), el("BUTTON")]) {
      expect(goesToComposer(press("w"), focused)).toBe(true);
      expect(goesToComposer(press("v", { ctrlKey: true }), focused)).toBe(true);
    }
  });
  it("leaves what moves, clicks or copies, and what is typed elsewhere", () => {
    for (const key of [" ", "Enter", "ArrowUp", "Dead"]) expect(goesToComposer(press(key), el("BUTTON"))).toBe(false);
    expect(goesToComposer(press("c", { ctrlKey: true }), el("BODY"))).toBe(false);
    expect(goesToComposer(press("w", { altKey: true }), el("BODY"))).toBe(false);
    expect(goesToComposer(press("w"), el("INPUT"))).toBe(false);
    expect(goesToComposer(press("w"), el("LI", ['[role="dialog"], [role="menu"]']))).toBe(false);
  });
  it("lets Y and N answer the card that has the focus", () => {
    const card = el("DIV", ["[data-approval-pending]"]);
    expect(goesToComposer(press("y"), card)).toBe(false);
    expect(goesToComposer(press("w"), card)).toBe(true);
    expect(goesToComposer(press("y"), el("BODY"))).toBe(true);
  });
});

describe("isComposing", () => {
  it("knows the Enter that confirms a word, in Safari too", () => {
    expect(isComposing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(isComposing({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isComposing({ isComposing: false, keyCode: 13 })).toBe(false);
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

describe("delivery shortcuts", () => {
  const enter = { ctrlKey: false, metaKey: false };
  const ctrl = { ...enter, ctrlKey: true };
  const cmd = { ...enter, metaKey: true };

  it.each([true, false])("keeps all send shortcuts when idle (queue on Enter: %s)", (queue) => {
    for (const keys of [enter, ctrl, cmd]) expect(enterDelivery(false, queue, keys)).toBe("auto");
  });

  it.each([true, false])("matches both button hints during a turn (queue on Enter: %s)", (queue) => {
    const hints = turnKeys(queue);
    for (const keys of [enter, ctrl, cmd]) {
      const delivery = enterDelivery(true, queue, keys);
      expect(delivery).toBe((keys === enter) === queue ? "auto" : "steer");
      expect(hints[delivery === "auto" ? "queue" : "steer"]).toBe(keys === enter ? "Enter" : "Mod+Enter");
    }
  });
});

describe("terminal navigation", () => {
  const key = (key: string, mods: Partial<KeyboardEvent> = {}, mac = false) => terminalShortcut({
    key, code: key, ctrlKey: !mac, metaKey: mac, shiftKey: false, altKey: false, getModifierState: () => false, ...mods,
  } as KeyboardEvent, mac);

  it("uses the terminal selection shortcut on each platform", () => {
    expect(key("a")).toBeUndefined();
    expect(key("A", { shiftKey: true })).toBe("all");
    expect(key("a", {}, true)).toBe("all");
    expect(key("a", { ctrlKey: true, metaKey: false }, true)).toBeUndefined();
  });

  it.each([true, false])("navigates scrollback without intercepting shell navigation (mac: %s)", (mac) => {
    expect(key("Home", { shiftKey: true }, mac)).toBe("start");
    expect(key("End", { shiftKey: true }, mac)).toBe("end");
    expect(key("Home", {}, mac)).toBeUndefined();
    expect(key("End", { shiftKey: true, keyCode: 229 }, mac)).toBeUndefined();
    expect(key("End", { shiftKey: true, isComposing: true }, mac)).toBeUndefined();
  });

  it("cycles tabs and passes through AltGr characters and unrelated keyboard layouts", () => {
    const bracket = { code: "BracketRight", altKey: true };
    expect(key("]", bracket)).toBe("next");
    expect(key("[", { ...bracket, code: "BracketLeft" })).toBe("previous");
    expect(key("}", { code: "BracketRight", shiftKey: true }, true)).toBe("next");
    expect(key("]", { ...bracket, getModifierState: (mod) => mod === "AltGraph" })).toBeUndefined();
    expect(key("]", { ...bracket, code: "Digit9" })).toBeUndefined();
    expect(key("ü", bracket)).toBeUndefined();
  });
});

describe("shortcut list", () => {
  it("has unique ids, every group used, labels that render", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = SHORTCUTS.flatMap((s) => s.keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(groupedShortcuts().map((g) => g.group)).toEqual(["general", "threads", "composer", "tools", "terminal"]);
    expect(kbd("Mod+1…9", false)).toBe("Ctrl 1…9");
    expect(kbd("Mod+/", true)).toBe("⌘/");
  });
});
