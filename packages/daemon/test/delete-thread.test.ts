import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Thread } from "@yume/protocol";
import { Trash } from "../src/trash.ts";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const branches = (repo: string) => run(repo, "branch", "--list", "--format=%(refname:short)").split("\n").sort();

/** Commits a new file. */
function commit(dir: string, name: string) {
  writeFileSync(join(dir, name), `${name}\n`);
  run(dir, "add", ".");
  run(dir, "commit", "--quiet", "-m", name);
}

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  run(dir, "init", "--quiet", "--initial-branch=main");
  run(dir, "config", "user.email", "test@example.com");
  run(dir, "config", "user.name", "Test");
  commit(dir, "a.txt");
}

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

  it("takes work that was never merged, and leaves another branch the agent moved to", async () => {
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    commit(path, "done.txt");
    writeFileSync(join(path, "draft.txt"), "draft\n");
    run(path, "switch", "--quiet", "-c", "feat/kept");
    run(repo, "worktree", "lock", path);
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["feat/kept", "main"]);
    expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(existsSync(dirname(path))).toBe(false);
  });

  it("takes the unmerged branch of a thread archived without its worktree", async () => {
    const thread = await newThread("worktree");
    commit(thread.worktree!.path, "done.txt");
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    expect(branches(repo)).toContain(thread.worktree!.branch);
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["main"]);
  });

  it("does not archive a thread whose changes cannot go to its branch", async () => {
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const settle = () => client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(path, "switch", "--quiet", "--detach");
    commit(path, "done.txt");
    await expect(settle()).rejects.toThrow(/not on yume/);
    run(path, "switch", "--quiet", "-c", "elsewhere");
    writeFileSync(join(path, "pending.txt"), "pending\n");
    await expect(settle()).rejects.toThrow(/not on yume/);
    expect(daemon.store.getThread(thread.id)!.archivedAt).toBeNull();
    // Once committed there, that branch holds everything.
    commit(path, "pending.txt");
    expect((await settle()).archivedAt).not.toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(run(repo, "show", "--name-only", "--format=", "elsewhere").trim()).toBe("pending.txt");
  });

  it("leaves a branch that moved on since the thread was archived", async () => {
    const thread = await newThread("worktree");
    const { branch } = thread.worktree!;
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(repo, "switch", "--quiet", branch);
    commit(repo, "mine.txt");
    run(repo, "switch", "--quiet", "main");
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["main", branch]);
  });

  it.each([false, true])("leaves the branch someone made again under the same name (archived first: %s)", async (archived) => {
    const thread = await newThread("worktree");
    const { path, branch } = thread.worktree!;
    run(path, "branch", "--move", "feat/kept");
    run(repo, "switch", "--quiet", "-c", branch);
    commit(repo, "mine.txt");
    run(repo, "switch", "--quiet", "-c", "backup");
    if (archived) await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(repo, "switch", "--quiet", "main");
    run(repo, "branch", "--quiet", "-D", "backup");
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["feat/kept", "main", branch]);
  });

  it("leaves its branch while the project folder is on it", async () => {
    const thread = await newThread("worktree");
    const { branch } = thread.worktree!;
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(repo, "switch", "--quiet", branch);
    await client.call("threads.delete", { threadId: thread.id });
    expect(branches(repo)).toEqual(["main", branch]);
  });

  it("takes what was set aside when its worktree came back, and nothing else with a name like it", async () => {
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    // A file in use would have stayed.
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "in-use.log"), "log\n");
    const { worktree } = await client.call("threads.update", { threadId: thread.id, archived: false });
    expect(worktree!.aside).toHaveLength(1);
    expect(existsSync(join(worktree!.aside![0]!, "in-use.log"))).toBe(true);
    const backup = `${path}-old-20261222`;
    mkdirSync(backup);
    await client.call("threads.delete", { threadId: thread.id });
    expect([path, worktree!.aside![0]!, backup].map((p) => existsSync(p))).toEqual([false, false, true]);
  });

  it("leaves a folder that a link put in the place of its worktree", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const moved = join(daemon.dir, "elsewhere");
    renameSync(dirname(path), moved);
    symlinkSync(moved, dirname(path), "junction");
    await client.call("threads.delete", { threadId: thread.id });
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(existsSync(join(path, "a.txt"))).toBe(true);
  });

  it("is done once when two windows ask for it", async () => {
    const thread = await newThread("worktree");
    const asked = await Promise.allSettled([1, 2].map(() => client.call("threads.delete", { threadId: thread.id })));
    expect(asked.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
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
    await client.call("threads.send", { threadId: thread.id, text: "First", attachments: [note] });
    await client.call("threads.send", { threadId: thread.id, text: "Later", delivery: "queue" });
    const hold = vi.spyOn(Trash.prototype, "hold").mockRejectedValueOnce(new Error("EBUSY: resource busy or locked"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    await expect(client.call("threads.delete", { threadId: thread.id })).rejects.toThrow(/still uses the files of this thread .*Close it, then delete the thread again/);
    expect([thread.worktree!.path, attachmentsOf(thread)].map((p) => existsSync(p))).toEqual([true, true]);
    expect(branches(repo)).toContain(thread.worktree!.branch);
    expect(daemon.turns.queue(thread.id).map((m) => m.text)).toEqual(["Later"]);

    hold.mockRestore();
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
