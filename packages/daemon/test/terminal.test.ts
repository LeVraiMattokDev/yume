import { ChildProcess, spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { Backlog, TerminalManager } from "../src/terminal.ts";
import { EventBus } from "../src/turns.ts";

vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  return { ...child, spawn: vi.fn(child.spawn) };
});

describe("pipe terminal", () => {
  async function pipe() {
    const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    vi.mocked(spawn).mockReturnValueOnce(child);
    const bus = new EventBus();
    const terminals = new TerminalManager(bus, { disablePty: true });
    const { terminalId } = await terminals.open("thread", process.cwd(), 80, 24);
    const output: string[] = [];
    bus.on("event", (e) => {
      if (e.type === "terminal.data") output.push(e.data);
    });
    const write = (data: string) => terminals.write(terminalId, data);
    return { child, output, write, close: () => terminals.close(terminalId) };
  }

  it("preserves UTF-8 characters and line endings across reads of both streams", async () => {
    const { child, output, close } = await pipe();
    for (const stream of [child.stdout, child.stderr]) {
      const bytes = Buffer.from("é夜🌙\r\nnext\n");
      for (const byte of bytes) stream.write(Buffer.from([byte]));
    }
    expect(output.join("")).toBe("é夜🌙\r\nnext\r\n".repeat(2));
    close();
  });

  it("erases a complete character and echoes a paste in one event", async () => {
    const { child, output, write, close } = await pipe();
    write("echo moon🌙\x7f!\r");
    expect(child.stdin.read().toString()).toBe("echo moon!\n");
    expect(output).toHaveLength(1);
    close();
  });

  it("keeps pasted lines separate without submitting a split CRLF twice", async () => {
    const { child, write, close } = await pipe();
    write("first\nsecond\r");
    write("\nthird\r");
    expect(child.stdin.read().toString()).toBe("first\nsecond\nthird\n");
    close();
  });

  it("reports a broken input pipe instead of throwing an unhandled stream error", async () => {
    const { child, output, close } = await pipe();
    child.stdin.emit("error", new Error("Pipe closed"));
    expect(output.join("")).toContain("Pipe closed");
    close();
  });

  it("stops forwarding delayed output as soon as the shell closes", async () => {
    const { child, output, close } = await pipe();
    close();
    child.stdout.write("late");
    expect(output).toEqual([]);
  });
});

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
  it("does not leave half a character at the start of the scrollback", () => {
    const backlog = new Backlog(80, 24);
    backlog.add("🌙" + "a".repeat(256 * 1024 - 1));
    expect(backlog.read().backlog.startsWith("a")).toBe(true);
    expect(backlog.read().sizes?.[0]?.length).toBe(256 * 1024 - 1);
  });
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
