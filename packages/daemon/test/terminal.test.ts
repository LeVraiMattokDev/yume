import { describe, expect, it, vi } from "vitest";
import { Backlog, TerminalManager } from "../src/terminal.ts";
import { EventBus } from "../src/turns.ts";

it("opens only one shell when desktop and phone ask for a new terminal together", async () => {
  vi.stubEnv("YUME_SHELL", process.execPath);
  const terminals = new TerminalManager(new EventBus(), { disablePty: true });
  try {
    const [desktop, phone] = await Promise.all([
      terminals.open("thread", process.cwd(), 80, 24),
      terminals.open("thread", process.cwd(), 40, 16),
    ]);
    expect(phone.terminalId).toBe(desktop.terminalId);
    expect(phone.sizes?.at(-1)).toMatchObject({ cols: 40, rows: 16 });
    terminals.close(phone.terminalId);
    expect(terminals.get(desktop.terminalId)).toBeUndefined();
  } finally {
    terminals.closeAll();
    vi.unstubAllEnvs();
  }
});

/** The parts of a backlog as the interface cuts them again. */
function parts(backlog: Backlog) {
  const { backlog: text, sizes } = backlog.read();
  let from = 0;
  return sizes!.map(({ cols, rows, length }) => [cols, rows, text.slice(from, (from += length))]);
}

describe("backlog of a terminal", () => {
  it("knows the size each part was printed for", () => {
    const backlog = new Backlog(80, 24);
    backlog.add("wide ");
    expect(backlog.resize(80, 24)).toBe(false);
    backlog.add("lines");
    expect(backlog.resize(40, 24)).toBe(true);
    backlog.add("narrow");
    // A size at which nothing was printed leaves no trace.
    backlog.resize(50, 24);
    backlog.resize(60, 24);
    expect(parts(backlog)).toEqual([[80, 24, "wide lines"], [40, 24, "narrow"], [60, 24, ""]]);
  });

  it("forgets the oldest output, across the sizes", () => {
    const backlog = new Backlog(80, 24);
    backlog.add("a".repeat(1000));
    backlog.resize(40, 24);
    backlog.add("b".repeat(1000));
    backlog.resize(60, 24);
    backlog.add("c".repeat(256 * 1024 - 500));
    expect(parts(backlog).map(([cols, , text]) => [cols, (text as string)[0], (text as string).length])).toEqual([
      [40, "b", 500],
      [60, "c", 256 * 1024 - 500],
    ]);
    backlog.add("d".repeat(300 * 1024));
    expect(parts(backlog)).toEqual([[60, 24, "d".repeat(256 * 1024)]]);
  });
});
