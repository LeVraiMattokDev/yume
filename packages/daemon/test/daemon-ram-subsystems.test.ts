import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BakuState } from "@yume/protocol";
import { BakuBrowser } from "../src/baku/browser.ts";
import { clearBrowserCache, findBrowser } from "../src/baku/chrome.ts";
import { BakuService, type BakuDeps } from "../src/baku/service.ts";
import * as gitModule from "../src/git.ts";
import { findFiles } from "../src/find-files.ts";
import { Backlog } from "../src/terminal.ts";

const BACKLOG_MAX = 256 * 1024;

function sliceBySizes(backlog: Backlog) {
  const { backlog: text, sizes } = backlog.read();
  let offset = 0;
  return (sizes ?? []).map(({ cols, rows, length }) => ({
    cols,
    rows,
    length,
    text: text.slice(offset, (offset += length)),
  }));
}

function makeBakuService(existingIds = new Set<string>()) {
  const bus = new EventEmitter();
  const deps = {
    store: {
      getThread: () => undefined,
      listMessages: () => [],
      recentAssistantMessages: () => [],
    },
    data: {
      get: (id: string) => (existingIds.has(id) ? { id, threadId: `t_${id}` } : undefined),
      nextRunAt: () => null,
    },
    providers: {},
    settings: { get: () => ({ bakus: true }) },
    threads: {},
    turns: {
      current: () => undefined,
      isRunning: () => false,
    },
    bus,
    dataDir: tmpdir(),
    remote: false,
  } as unknown as BakuDeps;
  return new BakuService(deps);
}

const expectedInert = (bakuId: string): BakuState => ({
  bakuId,
  browser: "off",
  holder: "baku",
  tabs: [],
  activeTab: null,
  dialog: null,
  shotAt: null,
  nextRunAt: null,
  said: null,
});

describe("Backlog chunked buffer", () => {
  it("handles heavy small chunked output past 256 KB with exact trailing bytes", () => {
    const backlog = new Backlog(80, 24);
    let expected = "";
    for (let i = 0; i < 4000; i++) {
      const chunk = `${String(i).padStart(4, "0")}-${"x".repeat(95)}\n`; // 100 chars
      backlog.add(chunk);
      expected += chunk;
    }
    expected = expected.slice(-BACKLOG_MAX);
    const result = backlog.read();
    expect(result.backlog.length).toBe(BACKLOG_MAX);
    expect(result.backlog).toBe(expected);
    expect(result.sizes).toEqual([{ cols: 80, rows: 24, length: BACKLOG_MAX }]);
    expect(backlog.read()).toEqual(result);
  });

  it("handles heavy large chunked output across multiple resizes at exact truncation boundaries", () => {
    const backlog = new Backlog(80, 24);
    let expected = "";
    const parts: { cols: number; rows: number; len: number }[] = [];
    const push = (cols: number, rows: number, data: string) => {
      backlog.resize(cols, rows);
      backlog.add(data);
      expected += data;
      const last = parts.at(-1);
      if (last && last.cols === cols && last.rows === rows) last.len += data.length;
      else parts.push({ cols, rows, len: data.length });
    };

    // Write 100 KB at 80x24, 100 KB at 100x30, then 100 KB at 120x40 (total 300 KB -> drops 44 KB from 80x24).
    for (let i = 0; i < 25; i++) push(80, 24, "A".repeat(4096));
    for (let i = 0; i < 25; i++) push(100, 30, "B".repeat(4096));
    for (let i = 0; i < 25; i++) push(120, 40, "C".repeat(4096));

    backlog.add("");
    expect(backlog.resize(120, 40)).toBe(false);

    const sliced = sliceBySizes(backlog);
    expect(backlog.read().backlog).toBe(expected.slice(-BACKLOG_MAX));
    expect(sliced.map(({ cols, rows, length }) => ({ cols, rows, length }))).toEqual([
      { cols: 80, rows: 24, length: 56 * 1024 },
      { cols: 100, rows: 30, length: 100 * 1024 },
      { cols: 120, rows: 40, length: 100 * 1024 },
    ]);
    expect(sliced[0]!.text).toBe("A".repeat(56 * 1024));
    expect(sliced[1]!.text).toBe("B".repeat(100 * 1024));
    expect(sliced[2]!.text).toBe("C".repeat(100 * 1024));
  });

  it("drops oldest chunked parts cleanly when exceeding boundary by exactly one byte and compacts head", () => {
    const backlog = new Backlog(80, 24);
    // Push 200 separate 1500-byte chunks (> 256 KB) to exercise head compaction without full-string slicing.
    let expected = "";
    for (let i = 0; i < 200; i++) {
      const ch = String.fromCharCode(65 + (i % 26));
      const chunk = ch.repeat(1500);
      backlog.add(chunk);
      expected += chunk;
    }
    const result = backlog.read();
    expect(result.backlog.length).toBe(BACKLOG_MAX);
    expect(result.backlog).toBe(expected.slice(-BACKLOG_MAX));
    expect(result.sizes).toEqual([{ cols: 80, rows: 24, length: BACKLOG_MAX }]);

    // Resize after filling to BACKLOG_MAX and add 1 byte: must trim exactly 1 byte from the first part.
    backlog.resize(90, 30);
    backlog.add("Z");
    const afterOne = sliceBySizes(backlog);
    expect(afterOne).toHaveLength(2);
    expect(afterOne[0]!.cols).toBe(80);
    expect(afterOne[0]!.length).toBe(BACKLOG_MAX - 1);
    expect(afterOne[0]!.text).toBe(expected.slice(-(BACKLOG_MAX - 1)));
    expect(afterOne[1]).toEqual({ cols: 90, rows: 30, length: 1, text: "Z" });
  });
});

describe("BakuService zombie Live prevention", () => {
  it("does not insert into live map when watch(missingId, false) is called", async () => {
    const service = makeBakuService();
    const live = (service as unknown as { live: Map<string, unknown> }).live;

    const result = await service.watch("baku_missing", false);
    expect(result).toEqual(expectedInert("baku_missing"));
    expect(live.has("baku_missing")).toBe(false);
    expect(live.size).toBe(0);
  });

  it("does not insert into live map when state(missingId) is called", () => {
    const service = makeBakuService();
    const live = (service as unknown as { live: Map<string, unknown> }).live;

    expect(service.state("baku_deleted")).toEqual(expectedInert("baku_deleted"));
    expect(live.has("baku_deleted")).toBe(false);
    expect(live.size).toBe(0);
  });

  it("does not insert into live map when watch(existingId, false) is called before watching", async () => {
    const service = makeBakuService(new Set(["baku_existing"]));
    const live = (service as unknown as { live: Map<string, unknown> }).live;

    const result = await service.watch("baku_existing", false);
    expect(result).toEqual(expectedInert("baku_existing"));
    expect(live.has("baku_existing")).toBe(false);
  });

  it("still decrements watchers cleanly for an active live entry", async () => {
    const service = makeBakuService(new Set(["baku_active"]));
    const live = (service as unknown as { live: Map<string, { watchers: number }> }).live;

    await service.watch("baku_active", true);
    expect(live.get("baku_active")?.watchers).toBe(1);
    await service.watch("baku_active", false);
    expect(live.get("baku_active")?.watchers).toBe(0);
  });
});

describe("BakuBrowser notice cap", () => {
  it("caps buffered notices to the newest 50 entries", () => {
    const browser = Object.create(BakuBrowser.prototype) as {
      notices: string[];
      pushNotice(n: string): void;
      takeNotices(): string[];
    };
    browser.notices = [];
    for (let i = 0; i < 65; i++) browser.pushNotice(`notice-${i}`);
    const notices = browser.takeNotices();
    expect(notices).toHaveLength(50);
    expect(notices[0]).toBe("notice-15");
    expect(notices.at(-1)).toBe("notice-64");
    expect(browser.takeNotices()).toEqual([]);
  });
});

describe("findFiles cache lifetime and rejection handling", () => {
  let root: string;

  beforeEach(() => {
    vi.useFakeTimers();
    root = mkdtempSync(join(tmpdir(), "yume-find-ram-"));
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "alpha.ts"), "");
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("expires cached entries after 10 s so idle memory is released and new files appear", async () => {
    const isGitSpy = vi.spyOn(gitModule, "isGitRepo").mockResolvedValue(false);
    expect((await findFiles(root, "alpha")).map((e) => e.path)).toEqual(["src/alpha.ts"]);
    expect(isGitSpy).toHaveBeenCalledTimes(1);

    writeFileSync(join(root, "src", "alphabet.ts"), "");
    expect((await findFiles(root, "alpha")).map((e) => e.path)).toEqual(["src/alpha.ts"]);
    expect(isGitSpy).toHaveBeenCalledTimes(1);

    // After KEEP_MS (10 s): timer clears cached entry, next call re-reads.
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await findFiles(root, "alpha")).map((e) => e.path)).toEqual(["src/alpha.ts", "src/alphabet.ts"]);
    expect(isGitSpy).toHaveBeenCalledTimes(2);
  });

  it("does not retain rejected promises in cache", async () => {
    const isGitSpy = vi
      .spyOn(gitModule, "isGitRepo")
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(false);

    await expect(findFiles(root, "alpha")).rejects.toThrow("boom");
    expect((await findFiles(root, "alpha")).map((e) => e.path)).toEqual(["src/alpha.ts"]);
    expect(isGitSpy).toHaveBeenCalledTimes(2);
  });

  it("bounds gitFiles output count to MAX_NAMES * 2", async () => {
    vi.spyOn(gitModule, "isGitRepo").mockResolvedValue(true);
    const total = 40_500;
    const names = Array.from({ length: total }, (_, i) => `H file_${String(i).padStart(5, "0")}.txt`);
    const stdout = `S sparse.txt\0${names.join("\0")}\0`;
    const list = vi.spyOn(gitModule, "git").mockResolvedValue({ stdout, stderr: "", code: 0 });

    // Both sides of the boundary exist on disk, so checking for deleted files cannot mask an off-by-one.
    for (const name of ["sparse.txt", "file_00001.txt", "file_39999.txt", "file_40000.txt", "file_40400.txt"]) {
      writeFileSync(join(root, name), "");
    }
    expect(await findFiles(root, "file_404")).toEqual([]);
    expect(list.mock.calls[0]?.[1]).toContain("-t");
    expect(await findFiles(root, "sparse")).toEqual([]);
    expect(await findFiles(root, "file_40000")).toEqual([]);
    expect(await findFiles(root, "file_00002")).toEqual([]);
    expect((await findFiles(root, "file_00001")).map((e) => e.path)).toEqual(["file_00001.txt"]);
    expect((await findFiles(root, "file_39999")).map((e) => e.path)).toEqual(["file_39999.txt"]);
  });

  it("drops an incomplete final Git path even if the truncated name exists on disk", async () => {
    vi.spyOn(gitModule, "isGitRepo").mockResolvedValue(true);
    vi.spyOn(gitModule, "git").mockResolvedValue({ stdout: "H src/alpha.ts\0H src/alpha", stderr: "", code: 0 });
    writeFileSync(join(root, "src", "alpha"), "");
    expect((await findFiles(root, "alpha")).map((e) => e.path)).toEqual(["src/alpha.ts"]);
  });
});

describe("findBrowser caching", () => {
  let dir: string;
  let fakeBin: string;

  beforeEach(() => {
    vi.useFakeTimers();
    clearBrowserCache();
    dir = mkdtempSync(join(tmpdir(), "yume-chrome-cache-"));
    fakeBin = join(dir, "fake-browser");
    writeFileSync(fakeBin, "");
  });

  afterEach(async () => {
    clearBrowserCache();
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("caches hits for 30 s and misses for 5 s", () => {
    const env: NodeJS.ProcessEnv = { YUME_BROWSER_BIN: fakeBin };
    expect(findBrowser(env)).toEqual({ label: "Browser", path: fakeBin });

    // Remove the file: within 30 s the cached hit is still returned.
    unlinkSync(fakeBin);
    expect(findBrowser(env)).toEqual({ label: "Browser", path: fakeBin });

    // After 30 s the hit expires and re-detection sees the missing binary.
    vi.advanceTimersByTime(30_000);
    expect(findBrowser(env)).toBeNull();

    // Recreate the file: within 5 s the cached miss is still returned.
    writeFileSync(fakeBin, "");
    vi.advanceTimersByTime(4_999);
    expect(findBrowser(env)).toBeNull();

    // At 5 s the miss expires and finds the newly installed binary.
    vi.advanceTimersByTime(1);
    expect(findBrowser(env)).toEqual({ label: "Browser", path: fakeBin });
  });

  it("invalidates cache immediately when CHROMIUM_PATH changes", () => {
    const envA: NodeJS.ProcessEnv = { YUME_BROWSER_BIN: fakeBin, CHROMIUM_PATH: "/path/a" };
    const envB: NodeJS.ProcessEnv = { YUME_BROWSER_BIN: fakeBin, CHROMIUM_PATH: "/path/b" };

    expect(findBrowser(envA)).toEqual({ label: "Browser", path: fakeBin });
    unlinkSync(fakeBin);

    expect(findBrowser(envA)).toEqual({ label: "Browser", path: fakeBin });

    expect(findBrowser(envB)).toBeNull();
  });
});
