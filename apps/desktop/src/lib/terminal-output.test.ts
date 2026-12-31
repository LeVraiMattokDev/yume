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
    resize(cols: number, rows: number) {
      this.cols = cols;
      this.rows = rows;
      events.push(`${cols}x${rows}`);
    },
    write(text: string, done?: () => void) {
      events.push(text);
      if (done) parsed = done;
    },
  };
  const output = new TerminalOutput(screen, () => events.push("fit"));
  return { output, events, parsed: () => parsed() };
}

describe("terminal output", () => {
  it("uses the last explicit viewport without reflowing data still in the parser", async () => {
    const { output, events, parsed } = open();
    const phone = { cols: 30, rows: 8 };
    const desktop = { cols: 90, rows: 18 };
    await output.restore({ backlog: "" });
    output.write("first", phone);
    output.write("more", phone);
    output.write("data", phone);
    output.write("", desktop);
    output.resize();
    output.resize();
    expect(events).toEqual(["80x16", "fit", "30x8", "first"]);
    parsed();
    expect(events.at(-1)).toBe("moredata");
    parsed();
    expect(events.slice(-3)).toEqual(["moredata", "90x18", "fit"]);
  });

  it("applies a remote resize during history replay and ignores frames after disposal", async () => {
    const { output, events, parsed } = open();
    const restoring = output.restore({ backlog: "old" });
    output.write("new", { cols: 40, rows: 12 });
    output.write("ignored", { cols: 100, rows: 25 });
    parsed();
    await restoring;
    expect(events).toEqual(["80x16", "old", "fit", "40x12", "new"]);
    output.dispose();
    parsed();
    expect(events.at(-1)).toBe("new");
  });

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
