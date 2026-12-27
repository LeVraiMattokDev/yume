import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Trash } from "../src/trash.ts";
import { until } from "./fixtures/daemon.ts";

describe("Trash", () => {
  let dir: string;
  let root: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-trash-"));
    root = join(dir, "data");
    mkdirSync(root);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  /** A folder with one file in it. */
  function folder(...names: string[]) {
    const path = join(...names);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "work.txt"), "work\n");
    return path;
  }
  const isWhole = (path: string) => existsSync(join(path, "work.txt"));
  const isEmpty = () => !existsSync(join(root, ".trash")) || readdirSync(join(root, ".trash")).length === 0;

  it("deletes for good what it held, and puts it back when it changes its mind", async () => {
    const trash = new Trash(root, ".trash");
    const paths = [folder(root, "a"), folder(root, "deep", "b")];
    const first = await trash.hold("me", [...paths, join(root, "missing")]);
    expect(paths.map((p) => existsSync(p))).toEqual([false, false]);
    await first.restore();
    expect(paths.map(isWhole)).toEqual([true, true]);
    (await trash.hold("me", paths)).drop();
    expect(paths.map((p) => existsSync(p))).toEqual([false, false]);
    await until("an empty trash", isEmpty);
  });

  // Only Windows keeps a folder in its place while a program works in it.
  it.runIf(process.platform === "win32")("holds all or nothing", async () => {
    const trash = new Trash(root, ".trash");
    const [free, used] = [folder(root, "free"), folder(root, "used")];
    const busy = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 60000)"], { cwd: used, stdio: ["ignore", "pipe", "ignore"] });
    try {
      // Until it runs, nothing keeps its folder.
      await once(busy.stdout, "data");
      await expect(trash.hold("me", [free, used])).rejects.toThrow(/EBUSY|EPERM|EACCES/);
      expect([free, used].map(isWhole)).toEqual([true, true]);
      expect(isEmpty()).toBe(true);
    } finally {
      busy.kill();
    }
  }, 20_000);

  it("puts back at the next start what still has its owner, and empties the rest", async () => {
    const [mine, theirs] = [folder(root, "worktrees", "p", "mine"), folder(root, "worktrees", "p", "theirs")];
    const closed = new Trash(root, ".trash");
    await closed.hold("me", [mine]);
    await closed.hold("deleted", [theirs]);
    rmSync(dirname(mine), { recursive: true });
    folder(root, ".trash", "dropped");
    writeFileSync(join(root, ".trash", "never-moved.from"), "{}");
    new Trash(root, ".trash", (owner) => owner === "me");
    await until("an empty trash", isEmpty);
    expect([mine, theirs].map(isWhole)).toEqual([true, false]);
  });

  it("deletes a link, not what it leads to", async () => {
    const outside = folder(dir, "outside");
    const work = folder(root, "work");
    symlinkSync(outside, join(work, "link"), "junction");
    symlinkSync(outside, join(root, "alias"), "junction");
    const trash = new Trash(root, ".trash");
    await trash.erase(work);
    await trash.erase(join(root, "alias"));
    expect([existsSync(work), existsSync(join(root, "alias"))]).toEqual([false, false]);
    expect(isWhole(outside)).toBe(true);
  });

  it("leaves alone what is outside of its folder, or behind a link", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const outside = folder(dir, "outside", "work");
    symlinkSync(dirname(outside), join(root, "worktrees"), "junction");
    const trash = new Trash(root, ".trash");
    for (const path of [outside, join(root, "worktrees", "work"), root]) {
      (await trash.hold("me", [path])).drop();
      await expect(trash.erase(path)).rejects.toThrow(/^Not in/);
    }
    expect(isWhole(outside)).toBe(true);
  }, 30_000);

  it("looks again before each try", async () => {
    const work = folder(root, "p", "work");
    const outside = folder(dir, "outside", "work");
    const moves = vi.spyOn(Trash.prototype as unknown as { move(): void }, "move").mockImplementationOnce(() => {
      renameSync(join(root, "p"), join(root, "old"));
      symlinkSync(dirname(outside), join(root, "p"), "junction");
      throw new Error("EBUSY");
    });
    await expect(new Trash(root, ".trash").hold("me", [work])).rejects.toThrow(/^Not in/);
    expect(moves.mock.calls.length).toBeGreaterThan(1);
    expect(isWhole(outside)).toBe(true);
  }, 30_000);

  it("never empties a folder its own place leads to", async () => {
    const outside = folder(dir, "outside");
    symlinkSync(outside, join(root, ".trash"), "junction");
    const mine = folder(root, "mine");
    const trash = new Trash(root, ".trash");
    await expect(trash.hold("me", [mine])).rejects.toThrow(/^Not in/);
    await expect(trash.erase(mine)).rejects.toThrow(/^Not in/);
    expect([outside, mine].map(isWhole)).toEqual([true, true]);
    expect(readFileSync(join(outside, "work.txt"), "utf8")).toBe("work\n");
  });
});
