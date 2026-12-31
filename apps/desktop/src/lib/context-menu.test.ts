import { describe, expect, it } from "vitest";
import { ARM_GUARD_MS, clickCounts, confirmStep, cutSelection, menuKeyAction, pasteText, type CutCommands, type MenuKeyState } from "./context-menu.ts";

/** A field holding "hello world" with "world" selected, and a page that records what ran. */
function page(copy: CutCommands["copy"]) {
  const field = { value: "hello world", start: 6, end: 11 };
  const clipboard: string[] = [];
  const ran: string[] = [];
  const cmd: CutCommands = {
    copy: async (text) => {
      await copy(text);
      clipboard.push(text);
    },
    restore: () => { ran.push("restore"); return true; },
    exec: (command) => {
      ran.push(command);
      // Like the WebView: a native cut that cannot write the clipboard does nothing.
      if (command === "cut") return false;
      field.value = field.value.slice(0, field.start) + field.value.slice(field.end);
      return true;
    },
  };
  return { field, clipboard, ran, cmd };
}

describe("cutSelection", () => {
  it.each([true, false])("never deletes or cuts a stale selection (copy succeeded: %s)", async (copied) => {
    const p = page(async () => { if (!copied) throw new Error("clipboard denied"); });
    p.cmd.restore = () => false;
    expect(await cutSelection("world", p.cmd)).toBe(false);
    expect(p.ran).toEqual([]);
    expect(p.field.value).toBe("hello world");
  });

  it("deletes the selection once it is in the clipboard", async () => {
    const p = page(async () => undefined);
    expect(await cutSelection("world", p.cmd)).toBe(true);
    expect(p.clipboard).toEqual(["world"]);
    expect(p.field.value).toBe("hello ");
    expect(p.ran).toEqual(["restore", "delete"]);
  });

  it("keeps the text when the clipboard cannot be written", async () => {
    const p = page(async () => {
      throw new Error("clipboard denied");
    });
    expect(await cutSelection("world", p.cmd)).toBe(false);
    expect(p.clipboard).toEqual([]);
    expect(p.field.value).toBe("hello world");
    expect(p.ran).not.toContain("delete");
    expect(p.ran).toEqual(["restore", "cut"]);
  });
});

describe("pasteText", () => {
  const ran = (text: string) => {
    const commands: string[][] = [];
    pasteText(text, (...command) => commands.push(command));
    return commands;
  };

  it("types a short text", () => {
    expect(ran("a <b>\n")).toEqual([["insertText", "a <b>\n"]]);
    expect(ran("")).toEqual([]);
  });

  it("puts a long one in at once, its tags and entities as they are, then types its last line end", () => {
    const lines = (line: string) => Array(200).fill(line).join("\n");
    expect(ran(lines("a <b> &amp; c"))).toEqual([["insertHTML", lines("a &lt;b> &amp;amp; c")]]);
    expect(ran(`${lines("log")}\n`)).toEqual([["insertHTML", lines("log")], ["insertText", "\n"]]);
  });
});

describe("menuKeyAction", () => {
  // Entries 0 to 4, entry 3 is a separator and entry 0 is disabled.
  const open = (active = -1): MenuKeyState => ({ asking: false, active, enabled: [1, 2, 4] });

  it("never lets Enter through to the field behind the menu", () => {
    expect(menuKeyAction({ key: "Enter" }, open())).toEqual({ kind: "swallow" });
    expect(menuKeyAction({ key: " " }, open())).toEqual({ kind: "swallow" });
    expect(menuKeyAction({ key: "Enter" }, { ...open(), enabled: [] })).toEqual({ kind: "swallow" });
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) expect(menuKeyAction({ key: "Enter", ...mod }, open())).toEqual({ kind: "swallow" });
  });

  it("runs the highlighted entry with Enter or Space", () => {
    expect(menuKeyAction({ key: "Enter" }, open(2))).toEqual({ kind: "run", index: 2 });
    expect(menuKeyAction({ key: " " }, open(4))).toEqual({ kind: "run", index: 4 });
    // A disabled entry under the mouse does not run.
    expect(menuKeyAction({ key: "Enter" }, open(0))).toEqual({ kind: "swallow" });
  });

  it("moves through enabled entries and wraps around", () => {
    expect(menuKeyAction({ key: "ArrowDown" }, open())).toEqual({ kind: "highlight", index: 1 });
    expect(menuKeyAction({ key: "ArrowUp" }, open())).toEqual({ kind: "highlight", index: 4 });
    expect(menuKeyAction({ key: "ArrowDown" }, open(4))).toEqual({ kind: "highlight", index: 1 });
    expect(menuKeyAction({ key: "ArrowUp" }, open(1))).toEqual({ kind: "highlight", index: 4 });
    expect(menuKeyAction({ key: "Home" }, open(4))).toEqual({ kind: "highlight", index: 1 });
    expect(menuKeyAction({ key: "End" }, open())).toEqual({ kind: "highlight", index: 4 });
  });

  it("keeps typing and editing keys away from the field", () => {
    for (const key of ["a", "Backspace", "Delete", "ArrowLeft", "PageDown"]) expect(menuKeyAction({ key }, open())).toEqual({ kind: "swallow" });
  });

  it("closes on Escape and Tab, and lets shortcuts go on after closing", () => {
    expect(menuKeyAction({ key: "Escape" }, open(1))).toEqual({ kind: "close", refocus: true, consume: true });
    expect(menuKeyAction({ key: "Tab" }, open())).toEqual({ kind: "close", refocus: true, consume: true });
    expect(menuKeyAction({ key: "c", ctrlKey: true }, open())).toEqual({ kind: "close", refocus: false, consume: false });
    expect(menuKeyAction({ key: "v", metaKey: true }, open())).toEqual({ kind: "close", refocus: false, consume: false });
  });

  it("leaves modifiers, function keys and confirmation buttons alone", () => {
    for (const key of ["Shift", "Control", "F10", "ContextMenu"]) expect(menuKeyAction({ key }, open())).toEqual({ kind: "pass" });
    expect(menuKeyAction({ key: "Enter" }, { ...open(), asking: true })).toEqual({ kind: "pass" });
    expect(menuKeyAction({ key: "Escape" }, { ...open(), asking: true })).toEqual({ kind: "close", refocus: true, consume: true });
  });
});

describe("confirmStep", () => {
  it("arms on the first click and runs on a later one", () => {
    expect(confirmStep(null, "delete", 1000)).toBe("arm");
    expect(confirmStep({ id: "delete", at: 1000 }, "delete", 1400)).toBe("run");
  });

  it("ignores the second half of a double click", () => {
    expect(confirmStep({ id: "delete", at: 1000 }, "delete", 1150)).toBe("ignore");
    expect(confirmStep({ id: "delete", at: 1000 }, "delete", 1399)).toBe("ignore");
  });

  it("arms another entry instead of running it", () => {
    expect(confirmStep({ id: "delete", at: 1000 }, "archive", 5000)).toBe("arm");
  });

  it("lets a confirmation button count only after the guard", () => {
    expect(clickCounts(1000, 1200)).toBe(false);
    expect(clickCounts(1000, 1000 + ARM_GUARD_MS)).toBe(true);
    // Opened from the keyboard: no delay.
    expect(clickCounts(0, Date.now())).toBe(true);
  });
});

describe("menuKeyAction in a confirmation", () => {
  it("keeps Tab inside the confirmation buttons", () => {
    const asking: MenuKeyState = { asking: true, active: -1, enabled: [0] };
    expect(menuKeyAction({ key: "Tab" }, asking)).toEqual({ kind: "cycle", back: false });
    expect(menuKeyAction({ key: "Tab", shiftKey: true }, asking)).toEqual({ kind: "cycle", back: true });
  });
});
