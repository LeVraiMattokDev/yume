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
  const output = new TerminalOutput(screen, () => { events.push("fit"); });
  return { output, events, parsed: () => parsed() };
}

describe("terminal output", () => {
  it("only enables typing when the viewport at the end of startup is ready", async () => {
    let release!: () => void;
    const screen = { cols: 80, rows: 16, resize() {}, write() {} };
    const opening: boolean[] = [];
    const output = new TerminalOutput(screen, (first) => {
      opening.push(first);
      return new Promise<void>((done) => { release = done; });
    });
    const start = output.restore({ backlog: "" });
    expect(output.ready).toBe(false);
    release();
    output.resize();
    await Promise.resolve();
    expect(output.ready).toBe(false);
    release();
    await start;
    expect(output.ready).toBe(true);
    output.resize();
    release();
    expect(opening).toEqual([true, true, false]);
  });

  it("waits for the old prompt to finish parsing before acknowledging a local resize", async () => {
    const { output, events, parsed } = open();
    await output.restore({ backlog: "" });
    output.write("prompt", { cols: 80, rows: 16 });
    output.write("", { cols: 40, rows: 12 });
    const confirmed = output.confirmSize({ cols: 40, rows: 12 }).then(() => events.push("ready"));
    await Promise.resolve();
    expect(events).toEqual(["80x16", "fit", "prompt"]);
    parsed();
    await confirmed;
    expect(events.slice(-2)).toEqual(["40x12", "ready"]);
  });

  it("does not override a newer remote size if an earlier resize reply arrives late", async () => {
    const { output, events } = open();
    await output.restore({ backlog: "" });
    output.write("", { cols: 60, rows: 17 });
    output.write("", { cols: 38, rows: 9 });
    await output.confirmSize({ cols: 60, rows: 17 });
    expect(events.at(-1)).toBe("38x9");
  });

  it("can close during a pending resize without touching the old screen", async () => {
    const { output, events, parsed } = open();
    await output.restore({ backlog: "" });
    output.write("prompt", { cols: 80, rows: 16 });
    output.write("", { cols: 90, rows: 17 });
    const confirmed = output.confirmSize({ cols: 90, rows: 17 });
    output.dispose();
    parsed();
    await confirmed;
    expect(events.at(-1)).toBe("prompt");
  });

  it("applies every confirmed local resize on daemons without a live grid", async () => {
    const { output, events } = open();
    await output.restore({ backlog: "" });
    await output.confirmSize({ cols: 55, rows: 15 });
    await output.confirmSize({ cols: 40, rows: 8 });
    expect(events.slice(-2)).toEqual(["55x15", "40x8"]);
  });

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
    expect(events.at(-1)).toBe("firstsecond");
    parsed();
    expect(events).toEqual(["120x20", "wide", "42x10", "phone", "80x16", "fit", "firstsecond", "fit", "third"]);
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
