import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as attachments from "../src/attachments.ts";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { Store } from "../src/store.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, writeFileSync: vi.fn(actual.writeFileSync), rmdirSync: vi.fn(actual.rmdirSync) };
});

const photo = { name: "photo.png", mime: "image/png", dataBase64: "AP+A" };
const receipt = { requestId: "a".repeat(32), fingerprint: "photo" };

/** ENOSPC can leave part of the second file on disk. */
function failSecondWrite() {
  const full = Object.assign(new Error("disk full on second write"), { code: "ENOSPC" });
  vi.mocked(writeFileSync).mockImplementationOnce(fs.writeFileSync).mockImplementationOnce((path) => {
    fs.writeFileSync(path, "partial");
    throw full;
  });
  return full;
}

describe("files of a send that could not be saved", () => {
  let dir: string;
  let tmp: string;
  let files: string;
  let db: ReturnType<typeof openDb>;
  let store: Store;
  let turns: TurnRunner;
  let threadId: string;
  const runner = () => {
    const registry = new ProviderRegistry();
    registry.register({
      descriptor: { id: "local", label: "Local", command: null, models: [], defaultModel: null, capabilities: { resume: false, mcp: false, interactiveApproval: false, images: false } },
      detect: async () => ({ state: "ready" }),
      runTurn: async () => {},
    });
    return new TurnRunner(store, registry, new EventBus(), { dataDir: dir });
  };
  const contents = () => ({
    scratch: readdirSync(tmp).sort(),
    attachments: existsSync(files) ? readdirSync(files, { recursive: true }).sort() : [],
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-turn-files-"));
    tmp = join(dir, "tmp");
    mkdirSync(tmp);
    for (const name of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(name, tmp);
    db = openDb(join(dir, "db.sqlite"));
    store = new Store(db.db);
    const project = store.createProject({ name: "Project", path: dir });
    threadId = store.createThread({ projectId: project.id, providerId: "local", model: null, mode: "approval-required", effort: null, cwd: dir, worktree: null, parentThreadId: null }).id;
    files = join(dir, "attachments", threadId);
    turns = runner();
  });
  afterEach(async () => {
    db.sqlite.pragma("query_only = 0");
    turns.interruptAll();
    await turns.waitForIdle(threadId);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    db.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(["start", "queue"])("removes a partial second file and the first copy on %s", (action) => {
    if (action === "queue") {
      turns.submit(threadId, "Running");
      turns.submit(threadId, "Keep this", [photo], "queue");
    }
    const before = contents();
    const rows = store.listQueued();
    const error = failSecondWrite();
    expect(() => turns.submit(threadId, "Broken", [photo, photo], "queue")).toThrow(error);
    expect(contents()).toEqual(before);
    expect(store.listQueued()).toEqual(rows);
  });

  it.each(["start", "queue"])("cleans up new files when writing the %s receipt fails", (action) => {
    if (action === "queue") turns.submit(threadId, "Running", [photo]);
    db.sqlite.exec("CREATE TEMP TRIGGER full BEFORE INSERT ON send_receipts BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const before = contents();
    const messages = store.listMessages(threadId);
    expect(() => turns.submit(threadId, "Broken", [photo], "auto", {}, receipt)).toThrow("disk full");
    expect(contents()).toEqual(before);
    expect(store.listMessages(threadId)).toEqual(messages);
    expect(store.listQueued()).toEqual([]);
  });

  it("reports the original error even if removing the scratch folder fails", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cleanupError = new Error("folder busy");
    vi.mocked(rmdirSync).mockImplementationOnce(() => { throw cleanupError; });
    const original = new Error("disk full");
    vi.spyOn(store, "saveReceipt").mockImplementationOnce(() => { throw original; });
    expect(() => turns.submit(threadId, "Broken", [], "auto", {}, receipt)).toThrow(original);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(threadId), cleanupError);
    expect(store.listMessages(threadId)).toEqual([]);
  });

  it("only removes the scratch folder when promotion fails, leaving the queued photo ready to retry", async () => {
    turns.submit(threadId, "First");
    turns.submit(threadId, "Keep this", [photo], "queue");
    turns.interrupt(threadId);
    await turns.waitForIdle(threadId);
    const before = contents();
    const { id } = turns.queue(threadId)[0]!;
    db.sqlite.pragma("query_only = 1");
    expect(() => turns.promote(threadId, id)).toThrow("readonly");
    db.sqlite.pragma("query_only = 0");
    expect(contents()).toEqual(before);
    expect(turns.queuedFiles(threadId, id)).toMatchObject([photo]);
    expect(turns.promote(threadId, id)).toBe(true);
    await turns.waitForIdle(threadId);
    expect(contents()).toEqual(before);
  });

  it.each(["write", "database"])("keeps previously stored files if upgrading a mixed queue entry fails at the %s", (failure) => {
    const path = join(files, "kept", photo.name);
    mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, "owned");
    const kept = { path, name: photo.name, mime: photo.mime, size: 5, isImage: true };
    store.addQueued({ id: "mixed", threadId, turnId: "turn", position: 1, text: "Old", files: [photo, kept, photo], extras: {}, createdAt: 0 });
    const before = contents();
    const rows = store.listQueued();
    if (failure === "database") db.sqlite.pragma("query_only = 1");
    else failSecondWrite();
    expect(runner).toThrow(failure === "database" ? /readonly/ : /disk full/);
    expect(contents()).toEqual(before);
    expect(store.listQueued()).toEqual(rows);
    expect(readFileSync(path, "utf8")).toBe("owned");
    db.sqlite.pragma("query_only = 0");
    expect(runner().queuedFiles(threadId, "mixed")).toMatchObject([photo, { dataBase64: Buffer.from("owned").toString("base64") }, photo]);
  });

  it("never overwrites another queue entry's file if its folder name is picked again", () => {
    turns.submit(threadId, "First");
    turns.submit(threadId, "Keep this", [photo], "queue");
    const stored = store.listQueued()[0]!.files[0]!;
    if (!("path" in stored)) throw new Error("Missing file path");
    vi.spyOn(attachments, "attachmentPath").mockReturnValueOnce(stored.path);
    expect(() => turns.submit(threadId, "Other", [{ ...photo, dataBase64: "Mg==" }], "queue")).toThrow(/EEXIST/);
    expect(readFileSync(stored.path, "base64")).toBe(photo.dataBase64);
    expect(turns.queue(threadId)).toHaveLength(1);
  });
});
