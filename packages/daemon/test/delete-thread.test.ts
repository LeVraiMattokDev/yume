import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Thread } from "@yume/protocol";
import { createWorktree, eraseWorktree } from "../src/git.ts";
import { Trash } from "../src/trash.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const branches = (repo: string) => run(repo, "branch", "--list", "--format=%(refname:short)").split("\n");
const isEmpty = (dir: string) => !existsSync(dir) || readdirSync(dir).length === 0;

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  run(dir, "init", "--quiet", "--initial-branch=main");
  run(dir, "config", "user.email", "test@example.com");
  run(dir, "config", "user.name", "Test");
  writeFileSync(join(dir, "a.txt"), "one\n");
  run(dir, "add", ".");
  run(dir, "commit", "--quiet", "-m", "init");
}

describe("erasing a worktree", () => {
  let dir: string;
  let repo: string;
  let trash: Trash;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-erase-"));
    repo = join(dir, "repo");
    makeRepo(repo);
    trash = new Trash(join(dir, ".trash"));
  });
  afterEach(async () => {
    await until("an empty trash", () => isEmpty(join(dir, ".trash")));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const newWorktree = (threadId = "thr_abcdef") => createWorktree({ repo, root: join(dir, "worktrees"), projectName: "p", threadId, title: "work" });

  it("takes the folder and the branch, with work that was never merged", async () => {
    const worktree = await newWorktree();
    writeFileSync(join(worktree.path, "done.txt"), "done\n");
    run(worktree.path, "add", ".");
    run(worktree.path, "commit", "--quiet", "-m", "work");
    writeFileSync(join(worktree.path, "draft.txt"), "draft\n");
    await eraseWorktree(repo, worktree, trash);
    expect(branches(repo)).toEqual(["main"]);
    expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(existsSync(join(dir, "worktrees", "p"))).toBe(false);
  });

  it("leaves the other worktrees of the project alone, and what a link leads to", async () => {
    const [worktree, other] = [await newWorktree(), await newWorktree("thr_ghijkl")];
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "mine.txt"), "mine\n");
    symlinkSync(outside, join(worktree.path, "link"), "junction");
    await eraseWorktree(repo, worktree, trash);
    expect(branches(repo)).toEqual(["main", other.branch]);
    expect(existsSync(join(other.path, "a.txt"))).toBe(true);
    await until("an empty trash", () => isEmpty(join(dir, ".trash")));
    expect(existsSync(join(outside, "mine.txt"))).toBe(true);
  });

  it("keeps another branch checked out in the worktree, and takes one that was locked", async () => {
    const worktree = await newWorktree();
    run(worktree.path, "switch", "--quiet", "-c", "feat/kept");
    run(repo, "worktree", "lock", worktree.path);
    await eraseWorktree(repo, worktree, trash);
    expect(branches(repo)).toEqual(["feat/kept", "main"]);
    expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("takes what an earlier removal set aside, and needs neither the folder nor the project to be there", async () => {
    const worktree = await newWorktree();
    const aside = `${worktree.path}-old-mb2x`;
    renameSync(worktree.path, aside);
    await eraseWorktree(repo, worktree, trash);
    expect(existsSync(aside)).toBe(false);
    expect(branches(repo)).toEqual(["main"]);
    await expect(eraseWorktree(join(dir, "gone"), worktree, trash)).resolves.toBeUndefined();
  });
});

it("empties at the next start what a deletion left in the trash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-trash-"));
  mkdirSync(join(dir, "left", "deep"), { recursive: true });
  new Trash(dir);
  await until("an empty trash", () => isEmpty(dir));
  rmSync(dir, { recursive: true });
});

describe("deleting a thread", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let projectId: string;
  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    repo = join(daemon.dir, "repo");
    makeRepo(repo);
    projectId = (await client.call("projects.create", { name: "p", path: repo })).id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  }, 30_000);

  const newThread = (workspace: "root" | "worktree") => client.call("threads.create", { projectId, providerId: "mock", model: "cloud", mode: "full-access", title: "Lanterns", workspace });
  const attachmentsOf = (thread: Thread) => join(daemon.dir, "attachments", thread.id);
  const note = { name: "note.txt", mime: "text/plain", dataBase64: Buffer.from("note").toString("base64") };

  it("erases its worktree, its branch, its checkpoints and its attachments", async () => {
    const thread = await newThread("worktree");
    const other = await newThread("worktree");
    await client.call("threads.send", { threadId: thread.id, text: "Add a night mode", attachments: [note] });
    await client.call("threads.send", { threadId: other.id, text: "Add a day mode", attachments: [note] });
    await Promise.all([thread, other].map((t) => daemon.turns.waitForIdle(t.id)));
    expect(existsSync(attachmentsOf(thread))).toBe(true);
    expect(run(repo, "for-each-ref", `refs/yume/checkpoints/${thread.id}/`)).not.toBe("");

    await client.call("threads.delete", { threadId: thread.id });

    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(existsSync(thread.worktree!.path)).toBe(false);
    expect(existsSync(attachmentsOf(thread))).toBe(false);
    expect(run(repo, "for-each-ref", `refs/yume/checkpoints/${thread.id}/`)).toBe("");
    expect(branches(repo)).toEqual(["main", other.worktree!.branch]);
    expect(existsSync(other.worktree!.path)).toBe(true);
    expect(existsSync(attachmentsOf(other))).toBe(true);
  });

  it("takes the branch of a thread archived without its worktree", async () => {
    const thread = await newThread("worktree");
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    expect(branches(repo)).toContain(thread.worktree!.branch);
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["main"]);
  });

  it("never touches the folder of the project", async () => {
    const thread = await newThread("root");
    await client.call("threads.send", { threadId: thread.id, text: "Hello", attachments: [note] });
    await client.call("threads.delete", { threadId: thread.id });
    expect(existsSync(attachmentsOf(thread))).toBe(false);
    expect(existsSync(join(repo, "a.txt"))).toBe(true);
    expect(branches(repo)).toEqual(["main"]);
  });

  it("keeps the thread whole, with its queue, while a program uses its worktree", async () => {
    const thread = await newThread("worktree");
    await client.call("threads.send", { threadId: thread.id, text: "First" });
    await client.call("threads.send", { threadId: thread.id, text: "Later", delivery: "queue" });
    const take = vi.spyOn(Trash.prototype, "take").mockRejectedValueOnce(new Error("EBUSY: resource busy or locked"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await expect(client.call("threads.delete", { threadId: thread.id })).rejects.toThrow(/still uses .*Close it, then delete the thread again/);
    expect(existsSync(thread.worktree!.path)).toBe(true);
    expect(branches(repo)).toContain(thread.worktree!.branch);
    expect(daemon.turns.queue(thread.id).map((m) => m.text)).toEqual(["Later"]);

    take.mockRestore();
    await client.call("threads.delete", { threadId: thread.id });
    expect(existsSync(dirname(thread.worktree!.path))).toBe(false);
    expect(branches(repo)).toEqual(["main"]);
  });

  it("deletes a thread whose project folder is gone", async () => {
    const thread = await newThread("worktree");
    renameSync(repo, `${repo}-moved`);
    await client.call("threads.delete", { threadId: thread.id });
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(existsSync(thread.worktree!.path)).toBe(false);
  });
});
