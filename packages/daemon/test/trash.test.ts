import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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
    const trash = new Trash(root);
    const paths = [folder(root, "a"), folder(root, "deep", "b")];
    const first = await trash.hold([...paths, join(root, "missing")]);
    expect(paths.map((p) => existsSync(p))).toEqual([false, false]);
    await first.restore();
    expect(paths.map(isWhole)).toEqual([true, true]);
    (await trash.hold(paths)).drop();
    expect(paths.map((p) => existsSync(p))).toEqual([false, false]);
    await until("an empty trash", isEmpty);
  });

  // Only Windows keeps a folder in its place while a program works in it.
  it.runIf(process.platform === "win32")("holds all or nothing", async () => {
    const trash = new Trash(root);
    const [free, used] = [folder(root, "free"), folder(root, "used")];
    const busy = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: used, stdio: "ignore" });
    try {
      await expect(trash.hold([free, used])).rejects.toThrow(/EBUSY|EPERM|EACCES/);
      expect([free, used].map(isWhole)).toEqual([true, true]);
      expect(isEmpty()).toBe(true);
    } finally {
      busy.kill();
    }
  }, 20_000);

  it("puts back at the next start what was only held, and empties the rest", async () => {
    const held = folder(root, "worktrees", "p", "work");
    await new Trash(root).hold([held]);
    rmSync(dirname(held), { recursive: true });
    folder(root, ".trash", "dropped");
    writeFileSync(join(root, ".trash", "never-moved.from"), held);
    new Trash(root);
    expect(isWhole(held)).toBe(true);
    await until("an empty trash", isEmpty);
  });

  it("deletes a link, not what it leads to", async () => {
    const outside = folder(dir, "outside");
    const work = folder(root, "work");
    symlinkSync(outside, join(work, "link"), "junction");
    symlinkSync(outside, join(root, "alias"), "junction");
    const trash = new Trash(root);
    await trash.erase(work);
    await trash.erase(join(root, "alias"));
    expect([existsSync(work), existsSync(join(root, "alias"))]).toEqual([false, false]);
    expect(isWhole(outside)).toBe(true);
  });

  it("leaves alone what is outside of its folder, or behind a link", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const outside = folder(dir, "outside", "work");
    symlinkSync(dirname(outside), join(root, "worktrees"), "junction");
    const trash = new Trash(root);
    for (const path of [outside, join(root, "worktrees", "work"), root]) {
      (await trash.hold([path])).drop();
      await expect(trash.erase(path)).rejects.toThrow(/^Not in/);
    }
    expect(isWhole(outside)).toBe(true);
  });

  it("never empties a folder its own place leads to", async () => {
    const outside = folder(dir, "outside");
    symlinkSync(outside, join(root, ".trash"), "junction");
    const mine = folder(root, "mine");
    const trash = new Trash(root);
    await expect(trash.hold([mine])).rejects.toThrow(/^Not in/);
    await expect(trash.erase(mine)).rejects.toThrow(/^Not in/);
    expect([outside, mine].map(isWhole)).toEqual([true, true]);
    expect(readFileSync(join(outside, "work.txt"), "utf8")).toBe("work\n");
  });
});
