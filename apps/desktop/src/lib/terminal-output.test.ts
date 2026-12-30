import { describe, expect, it } from "vitest";
import { TerminalOutput } from "./terminal-output.ts";

const history = {
  backlog: "widephone",
  sizes: [{ cols: 120, rows: 20, length: 4 }, { cols: 42, rows: 10, length: 5 }, { cols: 80, rows: 16, length: 0 }],
};

function open() {
  let parsed!: () => void;
  const events: string[] = [];
  const screen = {
    cols: 80, rows: 16,
    resize(cols: number, rows: number) { events.push(`${cols}x${rows}`); },
    write(text: string, done?: () => void) {
      events.push(text);
      if (done) parsed = done;
    },
  };
  const output = new TerminalOutput(screen, () => events.push("fit"));
  return { output, events, parsed: () => parsed() };
}

describe("terminal output", () => {
  it("waits for parsing at each recorded size before fitting and printing live output", async () => {
    const { output, events, parsed } = open();
    output.resize();
    const restoring = output.restore(history);
    output.write("first");
    output.resize();
    expect(events).toEqual(["120x20", "wide"]);
    parsed();
    await Promise.resolve();
    output.write("second");
    expect(events).toEqual(["120x20", "wide", "42x10", "phone"]);
    parsed();
    await restoring;
    expect(output.ready).toBe(true);
    output.resize();
    output.write("third");
    expect(events).toEqual(["120x20", "wide", "42x10", "phone", "80x16", "fit", "first", "second", "fit", "third"]);
  });

  it("does not touch a closed terminal after a pending write", async () => {
    const { output, events, parsed } = open();
    const restoring = output.restore(history);
    output.write("never");
    output.dispose();
    parsed();
    await restoring;
    output.resize();
    output.write("late");
    expect(events).toEqual(["120x20", "wide"]);
    expect(output.ready).toBe(false);
  });

  it("reads a legacy backlog without size information", async () => {
    const { output, events, parsed } = open();
    const restoring = output.restore({ backlog: "old" });
    parsed();
    await restoring;
    expect(events).toEqual(["80x16", "old", "fit"]);
  });
});
