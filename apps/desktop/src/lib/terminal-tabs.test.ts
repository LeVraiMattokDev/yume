import { describe, expect, it } from "vitest";
import { MAX_TERMINAL_SLOTS, type TerminalSession } from "@yume/protocol";
import { afterTerminalStop, freeTerminalSlot, rememberTerminal, resumeTerminal, selectTerminal, terminalSlots, terminalTabs, withTerminal } from "./terminal-tabs.ts";

const shell = (slot: number, terminalId = `term_${slot}`) => ({ slot, terminalId, shell: "/bin/sh" });
const session: TerminalSession = { ...shell(1), threadId: "thr_1", cwd: "/p", backend: "pty", backlog: "old output" };

describe("terminal tabs", () => {
  it("only resumes the exact shell selected before a disconnect", () => {
    const live = [shell(1), shell(2)];
    const previous = selectTerminal(live, 2);
    expect(resumeTerminal(live, previous)).toEqual(shell(2));
    live.pop();
    expect(resumeTerminal(live, previous)).toBeNull();
    expect(resumeTerminal([shell(2, "replacement")], previous)).toBeNull();
    expect(resumeTerminal([shell(1, "term_2")], previous)).toBeNull();
    expect(resumeTerminal([], previous)).toBeNull();
    expect(resumeTerminal(null, selectTerminal(live, 1))).toBeNull();
    expect(resumeTerminal([shell(3)], selectTerminal(live, 3))).toBeNull();
  });

  it("only offers extra slots when the daemon can list live shells", () => {
    const target = { url: "ws://localhost", token: "local" };
    rememberTerminal(target, "thr_1", 3);
    expect(terminalTabs(target, "thr_1", null)).toEqual({ live: [], slot: 1, multiple: false });
    expect(terminalTabs(target, "thr_1", [])).toEqual({ live: [], slot: 1, multiple: true });
    expect(withTerminal([], { ...session, slot: undefined })).toEqual([shell(1)]);
  });

  it("remembers a live tab only for the same thread and computer", () => {
    const here = { url: "ws://localhost", token: "local" };
    const live = [shell(1), shell(2), shell(3)];
    rememberTerminal(here, "thr_1", 3);
    expect(terminalTabs(here, "thr_1", live).slot).toBe(3);
    expect(terminalTabs(here, "thr_2", live).slot).toBe(1);
    expect(terminalTabs({ ...here, token: "other" }, "thr_1", live).slot).toBe(1);
    expect(terminalTabs(here, "thr_1", [shell(4), shell(2)]).slot).toBe(2);
    rememberTerminal(here, "thr_1", null);
    expect(terminalTabs(here, "thr_1", live).slot).toBe(1);
  });

  it("uses a gap before a higher slot and keeps the selected exit screen available for Enter", () => {
    const live = [shell(4), shell(1)];
    expect(terminalSlots(live, 3)).toEqual([1, 3, 4]);
    expect(freeTerminalSlot(terminalSlots(live, 3))).toBe(2);
    expect(terminalSlots(live, 1)).toEqual([1, 4]);
    expect(freeTerminalSlot(terminalSlots([...live, shell(2), shell(3)], 3))).toBeNull();
    expect(terminalTabs(null, "thr_1", [shell(0), shell(MAX_TERMINAL_SLOTS + 1), shell(1.5)]).live).toEqual([]);
  });

  it("replaces a restarted shell by slot without retaining scrollback or the old id", () => {
    const live = [shell(1), shell(2)];
    const updated = withTerminal(live, { ...session, ...shell(2, "replacement") });
    expect(updated).toEqual([shell(1), shell(2, "replacement")]);
    expect(live).toEqual([shell(1), shell(2)]);
  });

  it("stops a specific tab even if its exit arrived before the close reply", () => {
    const live = [shell(4), shell(2), shell(1)];
    const result = afterTerminalStop(live, 2);
    expect(result).toEqual({ live: [shell(1), shell(4)], slot: 1 });
    expect(afterTerminalStop(result.live, 2)).toEqual(result);
    expect(afterTerminalStop([shell(4)], 2)).toEqual({ live: [shell(4)], slot: 4 });
    expect(afterTerminalStop([shell(2)], 2)).toEqual({ live: [], slot: null });
    expect(afterTerminalStop([], 2)).toEqual({ live: [], slot: null });
  });
});
