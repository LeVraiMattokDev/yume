import { describe, expect, it } from "vitest";
import { MAX_TERMINAL_SLOTS, type TerminalSession, type TerminalSummary } from "@yume/protocol";
import { expectedSession, listTerminals, openParams, terminalTarget } from "./terminal-sessions.ts";

const shell = (slot: number, terminalId = `term_${slot}`): TerminalSummary => ({ slot, terminalId, shell: "/bin/sh" });
const session: TerminalSession = { ...shell(3), threadId: "thread", backend: "pty", cwd: "/tmp", backlog: "" };
const size = { cols: 40, rows: 20 };

describe("discovering and selecting a live shell", () => {
  it("uses the first live slot without creating a missing lower one", async () => {
    const list = [shell(4), shell(2)];
    const live = await listTerminals(async () => list, new Set());
    expect(live).toEqual([shell(2), shell(4)]);
    expect(list).toEqual([shell(4), shell(2)]);
    const first = terminalTarget(live, null)!;
    expect(openParams("thread", first, false, size)).toEqual({ threadId: "thread", slot: 2, expectedTerminalId: "term_2", ...size });
    expect(terminalTarget(live, shell(4))).toEqual(shell(4));
  });

  it("does not revive a shell that exited while the list was in flight", async () => {
    let finish!: (items: TerminalSummary[]) => void;
    const result = new Promise<TerminalSummary[]>((resolve) => (finish = resolve));
    const exited = new Set<string>();
    const found = listTerminals(() => result, exited);
    exited.add("term_3");
    finish([shell(1), shell(3)]);
    const live = await found;
    expect(live).toEqual([shell(1)]);
    expect(terminalTarget(live, shell(3))).toBeNull();
    expect(terminalTarget([], shell(3))).toBeNull();
    expect(terminalTarget([shell(3, "new")], shell(3))).toBeNull();
    expect(terminalTarget([shell(1, "term_3")], shell(3))).toBeNull();
  });

  it("requires an empty slot when explicitly opening a fresh terminal", () => {
    const first = terminalTarget([], null)!;
    expect(openParams("thread", first, false, size)).toEqual({ threadId: "thread", slot: 1, expectedTerminalId: null, ...size });
    const restart = { slot: 3, terminalId: null };
    expect(openParams("thread", restart, false, size).expectedTerminalId).toBeNull();
    expect(expectedSession(session, "thread", restart)).toBe(true);
    expect(terminalTarget([shell(3)], restart)).toBeNull();
  });

  it("only falls back to one shell if terminal.list is unsupported", async () => {
    const run = (message: string) => listTerminals(async () => { throw new Error(message); }, new Set());
    const live = await run("Unknown method: terminal.list");
    expect(live).toBeNull();
    const first = terminalTarget(live, null)!;
    expect(openParams("thread", first, true, size)).toEqual({ threadId: "thread", ...size });
    expect(terminalTarget(live, shell(3))).toBeNull();
    expect(() => openParams("thread", shell(3), true, size)).toThrow();
    expect(expectedSession({ ...session, slot: undefined }, "thread", first)).toBe(true);
    await expect(run("Timed out")).rejects.toThrow("Timed out");
    await expect(run("Connection closed")).rejects.toThrow("Connection closed");
  });

  it("rejects malformed or ambiguous lists without treating them as empty", async () => {
    for (const list of [
      [shell(0)], [shell(1.5)], [shell(MAX_TERMINAL_SLOTS + 1)], [shell(2, "")], [shell(1), shell(2, "term_1")],
      [shell(1), shell(1, "new")], [{ ...shell(1), shell: "" }], null,
    ]) {
      await expect(listTerminals(async () => list as TerminalSummary[], new Set(), "Invalid")).rejects.toThrow("Invalid");
    }
  });

  it("checks the returned thread, exact terminal id and slot before accepting input", () => {
    expect(expectedSession(session, "thread", shell(3))).toBe(true);
    for (const patch of [{ threadId: "other" }, { terminalId: "replacement" }, { terminalId: "" }, { slot: 4 }, { slot: undefined }]) {
      expect(expectedSession({ ...session, ...patch }, "thread", shell(3))).toBe(false);
    }
  });
});
