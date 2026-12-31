import { ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { text as readText } from "node:stream/consumers";
import { describe, expect, it, vi } from "vitest";
import { rpcParamSchemas } from "@yume/protocol";
import { Backlog, TerminalManager } from "../src/terminal.ts";
import { EventBus } from "../src/turns.ts";

vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  return { ...child, spawn: vi.fn(child.spawn) };
});

it("defaults legacy opens to slot one and accepts only slots one through four", () => {
  const open = rpcParamSchemas["terminal.open"];
  const params = { threadId: "thread", cols: 80, rows: 24 };
  expect(open.parse(params).slot).toBe(1);
  expect(open.parse(params).expectedTerminalId).toBeUndefined();
  for (const expectedTerminalId of ["", 1, true]) expect(open.safeParse({ ...params, expectedTerminalId }).success).toBe(false);
  for (const slot of [1, 2, 3, 4]) expect(open.parse({ ...params, slot }).slot).toBe(slot);
  for (const slot of [0, -1, 5, 1.5, "2", null, NaN]) expect(open.safeParse({ ...params, slot }).success).toBe(false);
  expect(rpcParamSchemas["terminal.list"].safeParse({}).success).toBe(false);
});

function pipeChild() {
  const child = Object.assign(new ChildProcess(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValueOnce(child);
  return child;
}

describe("pipe terminal", () => {
  async function pipe() {
    const child = pipeChild();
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
    // Each line is a separate write. A single read can return just the first one.
    child.stdin.end();
    expect(await readText(child.stdin)).toBe("first\nsecond\nthird\n");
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
    expect(desktop.slot).toBe(1);
    expect(phone).toMatchObject({ slot: 1, terminalId: desktop.terminalId });
    expect(phone.sizes?.at(-1)).toMatchObject({ cols: 40, rows: 16 });
    terminals.close(phone.terminalId);
    expect(terminals.get(desktop.terminalId)).toBeUndefined();
  } finally {
    terminals.closeAll();
    vi.unstubAllEnvs();
  }
});

describe("terminal slots", () => {
  it("keeps a replaced folder out of the original shell even when its path is unchanged", async () => {
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    const base = mkdtempSync(join(tmpdir(), "terminal-"));
    const cwd = join(base, "current");
    const moved = join(base, "moved");
    mkdirSync(cwd);
    try {
      const first = pipeChild();
      const session = await terminals.open("thread", cwd, 80, 24);
      const attach = () => terminals.open("thread", cwd, 40, 16, 1, session.terminalId);
      renameSync(cwd, moved);
      mkdirSync(cwd);
      vi.mocked(spawn).mockClear();
      await expect(attach()).rejects.toMatchObject({ code: "conflict" });
      await expect(terminals.open("thread", cwd, 80, 24, 2)).rejects.toMatchObject({ code: "conflict" });
      expect(() => terminals.write(session.terminalId, "echo hello\r")).toThrow("folder changed");
      expect(first.stdin.readableLength).toBe(0);
      expect(spawn).not.toHaveBeenCalled();
      expect(terminals.get(session.terminalId)?.backlog.read().sizes?.at(-1)?.cols).toBe(80);

      // Moving the real folder back restores access without discarding the user's shell.
      rmdirSync(cwd);
      renameSync(moved, cwd);
      expect((await attach()).terminalId).toBe(session.terminalId);
      terminals.write(session.terminalId, "echo hello\r");
      expect(first.stdin.readableLength).toBeGreaterThan(0);
    } finally {
      terminals.closeAll();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("rejects a directory swap while the terminal backend loads", async () => {
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    const base = mkdtempSync(join(tmpdir(), "terminal-"));
    const cwd = join(base, "current");
    mkdirSync(cwd);
    try {
      const opening = terminals.open("thread", cwd, 80, 24);
      renameSync(cwd, join(base, "old"));
      mkdirSync(cwd);
      await expect(opening).rejects.toMatchObject({ code: "conflict" });
      expect(terminals.list("thread")).toEqual([]);
    } finally {
      terminals.closeAll();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("never reattaches to or resizes a shell started in another folder", async () => {
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    pipeChild();
    const { terminalId } = await terminals.open("thread", process.cwd(), 80, 24, 3);
    try {
      for (const expected of [undefined, terminalId]) {
        await expect(terminals.open("thread", import.meta.dirname, 40, 16, 3, expected)).rejects.toMatchObject({ code: "conflict" });
      }
      const original = await terminals.open("thread", process.cwd(), 80, 24, 3, terminalId);
      expect(original.sizes?.every((s) => s.cols === 80)).toBe(true);
    } finally {
      terminals.closeAll();
    }
  });

  it("only lets the first client claim a slot both saw empty", async () => {
    vi.stubEnv("YUME_SHELL", process.execPath);
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    try {
      const claim = () => terminals.open("thread", process.cwd(), 80, 24, 2, null);
      const results = await Promise.allSettled([claim(), claim()]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject({ code: "conflict" });
      expect(terminals.list("thread")).toHaveLength(1);
    } finally {
      terminals.closeAll();
      vi.unstubAllEnvs();
    }
  });

  it("does not start a shell to list a thread or when given an invalid slot", async () => {
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    vi.mocked(spawn).mockClear();
    for (const slot of [0, 5, 1.5, NaN]) {
      await expect(terminals.open("thread", process.cwd(), 80, 24, slot)).rejects.toThrow("Invalid terminal slot");
    }
    expect(terminals.list("thread")).toEqual([]);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("shares only matching slots across concurrent opens and keeps input, history and sizes separate", async () => {
    const terminals = new TerminalManager(new EventBus(), { disablePty: true });
    const open = (slot?: number) => terminals.open("thread", process.cwd(), 80, 24, slot);
    vi.mocked(spawn).mockClear();
    const third = pipeChild();
    const first = pipeChild();
    const [three, one, again, legacy] = await Promise.all([open(3), open(1), open(3), open()]);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(again.terminalId).toBe(three.terminalId);
    expect(legacy.terminalId).toBe(one.terminalId);
    expect(one.terminalId).not.toBe(three.terminalId);

    terminals.write(three.terminalId, "third command\r");
    expect(third.stdin.read().toString()).toBe("third command\n");
    expect(first.stdin.read()).toBeNull();
    first.stdout.write("first output");
    terminals.resize(three.terminalId, 120, 50);
    third.stderr.write("third output");
    const list = terminals.list("thread");
    expect(list).toEqual([
      { slot: 1, terminalId: one.terminalId, shell: one.shell },
      { slot: 3, terminalId: three.terminalId, shell: three.shell },
    ]);
    list[0]!.slot = 2;
    const attached = await open();
    expect(attached.terminalId).toBe(one.terminalId);
    expect(attached.backlog).toContain("first output");
    expect(attached.backlog).not.toContain("third");
    expect(attached.sizes).toEqual([{ cols: 80, rows: 24, length: attached.backlog.length }]);
    const history = parts(terminals.get(three.terminalId)!.backlog);
    expect(history).toEqual([[80, 24, expect.stringContaining("third command")], [120, 50, "third output"]]);
    expect(history[0]![2]).not.toContain("first output");
    terminals.closeAll();
  });

  it("isolates exits, ignores late output after a slot is reused and closes every shell in the requested thread", async () => {
    const bus = new EventBus();
    const terminals = new TerminalManager(bus, { disablePty: true });
    const start = async (slot: number, thread = "thread") => {
      const child = pipeChild();
      const { terminalId } = await terminals.open(thread, process.cwd(), 80, 24, slot);
      return { child, terminalId };
    };
    const exits: [string, number | null][] = [];
    bus.on("event", (e) => {
      if (e.type === "terminal.exit") exits.push([e.terminalId, e.exitCode]);
    });
    const one = await start(1);
    const two = await start(2);
    const three = await start(3);
    const four = await start(4);
    const other = await start(1, "other");
    expect(terminals.list("thread").map((s) => s.slot)).toEqual([1, 2, 3, 4]);
    terminals.close(one.terminalId);
    expect(() => terminals.write(one.terminalId, "late")).toThrow("Terminal closed");
    const replacement = await start(1);
    expect(replacement.terminalId).not.toBe(one.terminalId);
    one.child.stdout.write("late output");
    one.child.emit("close", 9);
    two.child.emit("close", 7);
    expect(exits).toEqual([[one.terminalId, null], [two.terminalId, 7]]);
    expect(terminals.get(replacement.terminalId)!.backlog.read().backlog).not.toContain("late output");
    expect(terminals.list("thread").map((s) => s.slot)).toEqual([1, 3, 4]);
    terminals.closeThread("thread");
    expect(terminals.list("thread")).toEqual([]);
    expect(exits.slice(2)).toEqual([[three.terminalId, null], [four.terminalId, null], [replacement.terminalId, null]]);
    expect(terminals.list("other").map((s) => s.terminalId)).toEqual([other.terminalId]);
    terminals.closeAll();
    expect(terminals.list("other")).toEqual([]);
    expect(exits.at(-1)).toEqual([other.terminalId, null]);
  });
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
