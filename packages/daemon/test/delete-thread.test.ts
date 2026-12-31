import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Thread } from "@yume/protocol";
import { checkpointRef } from "../src/checkpoints.ts";
import { folderId } from "../src/git.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { Trash } from "../src/trash.ts";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";
import { HELD_MS, holdFolder } from "./fixtures/hold.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const branches = (repo: string) => run(repo, "branch", "--list", "--format=%(refname:short)").split("\n").sort();

/** Commits a new file. */
function commit(dir: string, name: string) {
  writeFileSync(join(dir, name), `${name}\n`);
  run(dir, "add", ".");
  run(dir, "commit", "--quiet", "-m", name);
}

/** A folder of someone else, or their work in one. */
function mine(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mine.txt"), "mine\n");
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

  it.each(["rewound", "another thread", "assistant"])("does not resend without files when the source message is invalid (%s)", async (source) => {
    const { id } = await newThread("root");
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    await client.call("threads.send", { threadId: id, text: "Read this", attachments: [note] });
    await daemon.turns.waitForIdle(id);
    const [asked, reply] = await client.call("threads.messages", { threadId: id });
    if (source === "rewound") await client.call("threads.rewind", { threadId: id, messageId: asked!.id, restoreFiles: false });
    const threadId = source === "another thread" ? (await newThread("root")).id : id;
    const filesOf = source === "assistant" ? reply!.id : asked!.id;
    const before = daemon.store.listMessages(threadId);
    await expect(client.call("threads.send", { threadId, filesOf, text: "Read this", delivery: "auto" })).rejects.toThrow("User message not found");
    expect(daemon.store.listMessages(threadId)).toEqual(before);
    expect(daemon.turns.queue(threadId)).toEqual([]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not undo an archive if a send sees the worktree disappear before the archive is saved", async () => {
    const { id: threadId, worktree } = await newThread("worktree");
    let resume!: () => void;
    const pause = vi.spyOn(ThreadService.prototype, "forgetCheckpoints").mockImplementationOnce(() => new Promise<void>((done) => (resume = done)));
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const settling = client.call("threads.settle", { threadId, removeWorktree: true });
    await vi.waitFor(() => expect(pause).toHaveBeenCalled(), { timeout: 10_000 });
    expect(existsSync(worktree!.path)).toBe(false);
    expect(daemon.store.getThread(threadId)?.archivedAt).toBeNull();
    const sending = client.call("threads.send", { threadId, text: "Late" }).catch((e: Error) => e.message);
    // Let the server receive the send before the archive completes.
    await client.call("daemon.info", {});
    resume();
    const archived = await settling;
    const result = await sending;
    await daemon.turns.waitForIdle(threadId);
    expect(result).toMatch(/archived/);
    expect(daemon.store.getThread(threadId)).toMatchObject({ archivedAt: archived.archivedAt, cwd: repo });
    expect(daemon.store.listMessages(threadId)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(worktree!.path)).toBe(false);
    const reopened = await client.call("threads.update", { threadId, archived: false });
    expect(reopened).toMatchObject({ archivedAt: null, cwd: worktree!.path });
    expect(existsSync(worktree!.path)).toBe(true);
  });

  it.each(["deleted", "archived"])("refuses new messages while a slow agent stops for a thread being %s", async (action) => {
    const thread = await newThread("root");
    const threadId = thread.id;
    let release!: () => void;
    let stopping = false;
    const run = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockImplementationOnce((ctx) => new Promise<void>((resolve) => {
      release = resolve;
      ctx.signal.addEventListener("abort", () => { stopping = true; });
    }));
    await client.call("threads.send", { threadId, text: "First" });
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    await client.call("threads.send", { threadId, text: "Already queued", delivery: "queue" });
    const other = await daemon.connect();
    const closing = action === "deleted" ? client.call("threads.delete", { threadId }) : client.call("threads.settle", { threadId });
    try {
      await vi.waitFor(() => expect(stopping).toBe(true));
      const attempts = await Promise.allSettled((["auto", "queue", "steer"] as const).map((delivery) =>
        other.call("threads.send", { threadId, delivery, text: delivery, attachments: [note] }),
      ));
      for (const result of attempts) expect(result).toMatchObject({ status: "rejected", reason: { message: "This thread is being closed" } });
      expect(await other.call("threads.queue", { threadId })).toMatchObject([{ text: "Already queued" }]);
      expect(existsSync(attachmentsOf(thread))).toBe(false);
    } finally {
      release();
      other.ws.close();
      await closing;
    }
    if (action === "archived") expect(await client.call("threads.queue", { threadId })).toMatchObject([{ text: "Already queued" }]);
    else expect(daemon.store.getThread(threadId)).toBeUndefined();
  });

  it("refuses a terminal in another repository at the worktree path and accepts the restored worktree", async () => {
    const { id: threadId, worktree } = await newThread("worktree");
    const path = worktree!.path;
    const previous = path + "-moved";
    const open = (slot: number) => client.call("terminal.open", { threadId, slot, cols: 80, rows: 24 });
    vi.stubEnv("YUME_SHELL", process.execPath);
    vi.stubEnv("NODE_REPL_HISTORY", "");
    try {
      renameSync(path, previous);
      makeRepo(path);
      for (const slot of [1, 2]) await expect(open(slot)).rejects.toThrow("not the worktree");
      expect(await client.call("terminal.list", { threadId })).toEqual([]);
      expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("a.txt\n");
      rmSync(path, { recursive: true, force: true });
      // A message brings the missing worktree back from its branch.
      vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
      await client.call("threads.send", { threadId, text: "Resume" });
      await daemon.turns.waitForIdle(threadId);
      expect(await open(2)).toMatchObject({ slot: 2, cwd: path });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("never opens a worktree terminal in the project folder while the thread is archived", async () => {
    const { id: threadId, worktree } = await newThread("worktree");
    const archived = await client.call("threads.settle", { threadId, removeWorktree: true });
    expect(archived.cwd).toBe(repo);
    expect(existsSync(worktree!.path)).toBe(false);
    const open = (slot?: number) => client.call("terminal.open", { threadId, slot, cols: 80, rows: 24 });
    vi.stubEnv("YUME_SHELL", process.execPath);
    vi.stubEnv("NODE_REPL_HISTORY", "");
    try {
      await expect(open()).rejects.toThrow("archived");
      await expect(open(4)).rejects.toThrow("archived");
      expect(await client.call("terminal.list", { threadId })).toEqual([]);
      await client.call("threads.update", { threadId, archived: false });
      expect(await open()).toMatchObject({ slot: 1, cwd: worktree!.path });
      expect(await open(4)).toMatchObject({ slot: 4, cwd: worktree!.path });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["deleted", "archived"])("does not start a shell while its thread is being %s", async (action) => {
    const { id: threadId } = await newThread("root");
    let resume!: () => void;
    const halt = vi.spyOn(daemon.turns, "halt").mockImplementationOnce(() => new Promise<void>((done) => (resume = done)));
    const open = vi.spyOn(TerminalManager.prototype, "open").mockRejectedValueOnce(new Error("Unexpected shell"));
    const removing = action === "deleted" ? client.call("threads.delete", { threadId }) : client.call("threads.settle", { threadId, removeWorktree: false });
    await vi.waitFor(() => expect(halt).toHaveBeenCalled());
    const opening = client.call("terminal.open", { threadId, cols: 80, rows: 24 }).catch((e: Error) => e.message);
    // Both requests have reached the server before closing resumes.
    await client.call("daemon.info", {});
    resume();
    await removing;
    expect(await opening).toMatch(action === "deleted" ? /Thread not found/ : /Thread changed/);
    expect(open).not.toHaveBeenCalled();
  });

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

  it("does not archive a thread whose worktree git keeps, and goes on working there", async () => {
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const settle = () => client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(repo, "worktree", "lock", "--reason", "mine", path);
    writeFileSync(join(path, "a.txt"), "thread\n");
    await expect(settle()).rejects.toThrow(/could not remove the worktree of this thread .*lock reason: mine/);
    expect(daemon.store.getThread(thread.id)).toMatchObject({ archivedAt: null, cwd: path, worktree: thread.worktree! });
    // Saved on its branch all the same, and still there.
    expect(run(path, "status", "--porcelain")).toBe("");
    expect(existsSync(join(path, "a.txt"))).toBe(true);

    writeFileSync(join(repo, "a.txt"), "mine\n");
    writeFileSync(join(path, "a.txt"), "again\n");
    await client.call("git.discard", { threadId: thread.id, path: "a.txt" });
    expect([repo, path].map((dir) => readFileSync(join(dir, "a.txt"), "utf8").trim())).toEqual(["mine", "thread"]);
    run(repo, "worktree", "unlock", path);
    expect((await settle()).cwd).toBe(repo);
    expect(existsSync(path)).toBe(false);
  });

  it("does not archive a thread whose worktree gets a new file once its changes are saved", async () => {
    const thread = await newThread("worktree");
    const { path, branch } = thread.worktree!;
    const settle = () => client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    // Git would not see the new file by itself.
    run(repo, "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(repo, ".git", "hooks", "post-commit"), "#!/bin/sh\necho report > report.txt\n", { mode: 0o755 });
    writeFileSync(join(path, "a.txt"), "thread\n");
    await expect(settle()).rejects.toThrow(/changed after its work was saved: report\.txt\. Nothing was removed/);
    expect(daemon.store.getThread(thread.id)).toMatchObject({ archivedAt: null, cwd: path });
    expect(readFileSync(join(path, "report.txt"), "utf8")).toBe("report\n");

    await settle();
    expect(existsSync(path)).toBe(false);
    expect(run(repo, "show", `${branch}:a.txt`, `${branch}:report.txt`).split("\n")).toEqual(["thread", "report"]);
  });

  it("archives a thread whose project has a submodule, once nothing in there is left to save", async () => {
    const library = join(daemon.dir, "library");
    makeRepo(library);
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const settle = () => client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    run(path, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library, "lib");
    writeFileSync(join(path, "lib", "new.txt"), "new\n");
    await expect(settle()).rejects.toThrow(/another git repository with work that Yume finds nowhere else: lib\./);
    expect(existsSync(join(path, "lib", "new.txt"))).toBe(true);
    rmSync(join(path, "lib", "new.txt"));
    await settle();
    expect(existsSync(path)).toBe(false);
  });

  it("works in the worktree it checked, wherever the thread says it is", async () => {
    const { id: threadId, worktree } = await newThread("worktree");
    const { path } = worktree!;
    // As an older Yume left a thread whose worktree git had kept.
    daemon.store.updateThread(threadId, { cwd: repo });
    const head = run(repo, "rev-parse", "HEAD");
    for (const dir of [repo, path]) {
      writeFileSync(join(dir, "a.txt"), "edited\n");
      writeFileSync(join(dir, "new.txt"), "new\n");
    }
    await client.call("git.discard", { threadId, path: "a.txt" });
    await client.call("git.commit", { threadId, message: "New" });
    expect(run(path, "show", "--name-only", "--format=", "HEAD")).toBe("new.txt");
    expect(run(path, "status", "--porcelain")).toBe("");
    expect(run(repo, "rev-parse", "HEAD")).toBe(head);
    expect(run(repo, "status", "--porcelain").split("\n")).toEqual(["M a.txt", "?? new.txt"]);
  });

  it.each([
    ["in the project folder", "root", false],
    ["with its worktree", "worktree", false],
    ["without its worktree", "worktree", true],
  ] as const)("changes nothing in git for a thread archived %s", async (_kind, workspace, removeWorktree) => {
    const { id: threadId, worktree } = await newThread(workspace);
    if (worktree) commit(worktree.path, "done.txt");
    await client.call("threads.settle", { threadId, removeWorktree });
    const dirs = [repo, ...(worktree && !removeWorktree ? [worktree.path] : [])];
    for (const dir of dirs) writeFileSync(join(dir, "a.txt"), "mine\n");
    const state = () => [run(repo, "for-each-ref"), ...dirs.map((dir) => run(dir, "status", "--porcelain"))];
    const before = state();
    const archived = "This thread is archived";
    await expect(client.call("git.discard", { threadId, path: "a.txt" })).rejects.toThrow(archived);
    await expect(client.call("git.discardAll", { threadId })).rejects.toThrow(archived);
    await expect(client.call("git.commit", { threadId, message: "Mine" })).rejects.toThrow(archived);
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(archived);
    await expect(client.call("git.pullRequest", { threadId })).rejects.toThrow(archived);
    expect(state()).toEqual(before);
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
    const release = await holdFolder(path);
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    await release();
    writeFileSync(join(path, "in-use.log"), "log\n");
    writeFileSync(join(path, ".git"), `gitdir: ${join(repo, ".git", "worktrees", basename(path))}\n`);
    const { worktree } = await client.call("threads.update", { threadId: thread.id, archived: false });
    expect(worktree!.aside).toHaveLength(1);
    expect(existsSync(join(worktree!.aside![0]!, "in-use.log"))).toBe(true);
    const backup = `${path}-old-20261222`;
    mkdirSync(backup);
    await client.call("threads.delete", { threadId: thread.id });
    expect([path, worktree!.aside![0]!, backup].map((p) => existsSync(p))).toEqual([false, false, true]);
  }, HELD_MS);

  it.each([
    ["that took the place of one set aside", true],
    ["that an older Yume set aside", false],
  ])("leaves a folder %s", async (_kind, known) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const aside = `${path}-old-1`;
    mine(aside);
    // The folder set aside had another identity, or none that is known.
    const left = known ? { left: ["1 1"] } : {};
    daemon.store.updateThread(thread.id, { worktree: { ...thread.worktree!, aside: [aside], ...left } });
    await client.call("threads.delete", { threadId: thread.id });
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(aside)).toEqual(["mine.txt"]);
  });

  it.each(["its worktree", "a folder set aside"])("leaves a folder that takes the place of %s between two tries", async (kind) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    const aside = `${path}-old-1`;
    mkdirSync(aside);
    daemon.store.updateThread(thread.id, { worktree: { ...thread.worktree!, aside: [aside], left: [(await folderId(aside))!] } });
    const [taken, other] = kind === "its worktree" ? [path, aside] : [aside, path];

    const trash = Trash.prototype as unknown as { move(from: string, to: string, id?: string): void };
    const { move } = trash;
    let tries = 0;
    vi.spyOn(trash, "move").mockImplementation(function (this: typeof trash, from, to, id) {
      if (from === taken && !tries++) {
        renameSync(taken, join(daemon.dir, "gone"));
        mine(taken);
        throw new Error("EBUSY: resource busy or locked");
      }
      move.call(this, from, to, id);
    });
    await client.call("threads.delete", { threadId: thread.id });
    expect(tries).toBe(2);
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(readdirSync(taken)).toEqual(["mine.txt"]);
    expect(existsSync(other)).toBe(false);
  });

  it.each([
    ["made again there", (path: string) => rmSync(path, { recursive: true, maxRetries: 5 }), ["mine.txt"]],
    ["emptied by hand", (path: string) => readdirSync(path).forEach((name) => rmSync(join(path, name), { recursive: true })), ["mine.txt"]],
    ["left without its .git", (path: string) => rmSync(join(path, ".git")), ["a.txt", "mine.txt"]],
  ])("leaves a plain folder %s", async (_kind, change, files) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    change(path);
    mine(path);
    await expect(client.call("threads.settle", { threadId: thread.id, removeWorktree: true })).rejects.toThrow(/Something else took the place/);
    expect(daemon.store.getThread(thread.id)!.archivedAt).toBeNull();
    await client.call("threads.delete", { threadId: thread.id });
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(readdirSync(path).sort()).toEqual(files);
  });

  it("neither moves nor deletes a folder made where an archived thread had its worktree", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    mine(path);
    await expect(client.call("threads.update", { threadId: thread.id, archived: false })).rejects.toThrow(/Something else is now where the worktree of this thread was/);
    expect(daemon.store.getThread(thread.id)!.archivedAt).not.toBeNull();
    await client.call("threads.delete", { threadId: thread.id });
    expect(readdirSync(dirname(path))).toEqual([basename(path)]);
    expect(readdirSync(path)).toEqual(["mine.txt"]);
  });

  it.each([
    ["locked by hand", "added with --lock"],
    ["that git was stopped in the middle of making", "initializing"],
  ])("leaves a worktree %s where an archived thread had its own, on its branch", async (_kind, reason) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path, branch } = thread.worktree!;
    await client.call("threads.settle", { threadId: thread.id, removeWorktree: true });
    // Without its index, as Yume leaves one when it is stopped.
    run(repo, "worktree", "add", "--quiet", "--lock", "--no-checkout", path, branch);
    writeFileSync(join(repo, ".git", "worktrees", basename(path), "locked"), reason);
    mine(path);
    await client.call("threads.update", { threadId: thread.id, archived: false });
    expect(readdirSync(path).sort()).toEqual([".git", "mine.txt"]);
    await expect(client.call("git.discardAll", { threadId: thread.id })).rejects.toThrow(/not the worktree of this thread any more/);
    await client.call("threads.delete", { threadId: thread.id });
    expect(readdirSync(path).sort()).toEqual([".git", "mine.txt"]);
    expect(branches(repo)).toContain(branch);
  });

  it("takes the worktree an older Yume made", async () => {
    const thread = await newThread("worktree");
    const { mark: _mark, folder: _folder, ...older } = thread.worktree!;
    daemon.store.updateThread(thread.id, { worktree: older });
    await client.call("threads.delete", { threadId: thread.id });
    expect(existsSync(older.path)).toBe(false);
    expect(branches(repo)).toEqual(["main"]);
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

  it("leaves the worktree of someone else whose project is gone too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const thread = await newThread("worktree");
    const { path } = thread.worktree!;
    run(repo, "worktree", "remove", "--force", path);
    run(repo, "worktree", "add", "--quiet", "-b", "mine", path);
    mine(path);
    renameSync(repo, `${repo}-moved`);
    await client.call("threads.delete", { threadId: thread.id });
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(readdirSync(path).sort()).toEqual([".git", "a.txt", "mine.txt"]);
  });
});

describe("what took the place of a worktree", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let project: string;
  let thread: Thread;
  /** Where the worktree was. */
  let path: string;
  let turns: string[];

  beforeEach(async () => {
    daemon = await startDaemon();
    turns = [];
    daemon.providers.register({
      descriptor: { id: "quick", label: "Quick", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false, compact: true } },
      detect: async () => ({ state: "ready" }),
      runTurn: async (ctx) => {
        turns.push(ctx.compact ? "compact" : ctx.prompt);
        ctx.emit({ type: "session", sessionId: "s1" });
      },
    });
    client = await daemon.connect();
    project = join(daemon.dir, "repo");
    makeRepo(project);
    const { id: projectId } = await client.call("projects.create", { name: "p", path: project });
    thread = await client.call("threads.create", { projectId, providerId: "quick", mode: "full-access", title: "Lanterns", workspace: "worktree" });
    path = thread.worktree!.path;
    await say("First");
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    client.ws.close();
    await daemon.stop();
  }, 30_000);

  const say = async (text: string) => {
    const sent = await client.call("threads.send", { threadId: thread.id, text });
    await daemon.turns.waitForIdle(thread.id);
    return sent;
  };
  /** Work of someone else: a commit, something staged, an edit and a new file. */
  const replace = (make: () => void) => {
    run(project, "worktree", "remove", "--force", path);
    make();
    writeFileSync(join(path, "staged.txt"), "staged\n");
    run(path, "add", "staged.txt");
    writeFileSync(join(path, "a.txt"), "edited\n");
    writeFileSync(join(path, "new.txt"), "new\n");
  };
  const state = () => ({
    files: readdirSync(path).filter((name) => name !== ".git").sort().map((name) => [name, readFileSync(join(path, name), "utf8")]),
    index: run(path, "ls-files", "--stage"),
    refs: run(path, "for-each-ref"),
    head: run(path, "rev-parse", "HEAD"),
    objects: run(path, "count-objects"),
  });

  it.each(["a repository of its own", "a worktree of another project"])("is left as it is by turns, discards, rewinds and deletions: %s", async (kind) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [first] = daemon.store.listMessages(thread.id);
    replace(() => {
      if (kind === "a repository of its own") return makeRepo(path);
      const other = join(daemon.dir, "other");
      makeRepo(other);
      run(other, "worktree", "add", "--quiet", "-b", thread.worktree!.branch, path);
    });
    // As if an older Yume had saved a checkpoint there.
    run(path, "update-ref", checkpointRef(thread.id, first!.turnId!), "HEAD");
    const before = state();
    const lost = /not the worktree of this thread any more/;

    await say("Second");
    expect(turns).toEqual(["First"]);
    expect(await client.call("threads.failure", { threadId: thread.id })).toMatchObject({ error: expect.stringMatching(lost) });
    expect(await client.call("threads.checkpoints", { threadId: thread.id })).toEqual([first!.turnId]);
    await expect(client.call("threads.compact", { threadId: thread.id })).rejects.toThrow(lost);
    await expect(client.call("git.discard", { threadId: thread.id, path: "a.txt" })).rejects.toThrow(lost);
    await expect(client.call("git.discardAll", { threadId: thread.id })).rejects.toThrow(lost);
    await expect(client.call("threads.rewind", { threadId: thread.id, messageId: first!.id, restoreFiles: true })).rejects.toThrow(lost);
    await expect(client.call("threads.settle", { threadId: thread.id, removeWorktree: true })).rejects.toThrow(/Something else took the place/);
    expect(turns).toEqual(["First"]);
    expect(state()).toEqual(before);

    await client.call("threads.delete", { threadId: thread.id });
    expect(daemon.store.getThread(thread.id)).toBeUndefined();
    expect(state()).toEqual(before);
    expect(run(project, "for-each-ref", "refs/yume/")).toBe("");
  });

  it.each(["another branch", "the branch of the thread"])("is left as it is when it is a worktree of the same project, on %s", async (kind) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { id: threadId, worktree } = thread;
    const [first] = daemon.store.listMessages(threadId);
    replace(() => run(project, "worktree", "add", "--quiet", path, ...(kind === "another branch" ? ["-b", "mine"] : [worktree!.branch])));
    const read = () => {
      const { refs: _refs, ...rest } = state();
      return rest;
    };
    const before = read();
    const lost = /not the worktree of this thread any more/;

    await say("Second");
    expect(turns).toEqual(["First"]);
    await expect(client.call("threads.compact", { threadId })).rejects.toThrow(lost);
    await expect(client.call("git.commit", { threadId, message: "Mine" })).rejects.toThrow(lost);
    await expect(client.call("git.pullRequest", { threadId })).rejects.toThrow(lost);
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(/Something else took the place/);
    await expect(client.call("git.discard", { threadId, path: "a.txt" })).rejects.toThrow(lost);
    await expect(client.call("git.discardAll", { threadId })).rejects.toThrow(lost);
    await expect(client.call("threads.rewind", { threadId, messageId: first!.id, restoreFiles: true })).rejects.toThrow(lost);
    await expect(client.call("threads.settle", { threadId, removeWorktree: true })).rejects.toThrow(/Something else took the place/);
    await client.call("threads.delete", { threadId });
    expect(daemon.store.getThread(threadId)).toBeUndefined();
    expect(read()).toEqual(before);
    expect(run(path, "branch", "--show-current")).toBe(kind === "another branch" ? "mine" : worktree!.branch);
  });

  it.each([
    ["switched", ["switch", "--quiet", "-c", "feat/kept"]],
    ["renamed", ["branch", "--move", "feat/kept"]],
    ["left", ["switch", "--quiet", "--detach"]],
  ])("is not a worktree whose branch was %s, made by an older Yume or not", async (_kind, command) => {
    const { mark, ...older } = daemon.store.getThread(thread.id)!.worktree!;
    expect(mark).toBeTruthy();
    run(path, ...command);
    await say("Second");
    daemon.store.updateThread(thread.id, { worktree: older });
    rmSync(run(path, "rev-parse", "--git-path", "yume"));
    await say("Third");
    expect(turns).toEqual(["First", "Second", "Third"]);
    // Marked by that turn: what git remembers of its branches no longer matters.
    expect(daemon.store.getThread(thread.id)!.worktree!.mark).toBeTruthy();
    run(path, "reflog", "expire", "--expire=all", "--all");
    await say("Fourth");
    expect(turns).toHaveLength(4);

    // Without a mark, one that was never on the branch of the thread is not its worktree.
    daemon.store.updateThread(thread.id, { worktree: older });
    replace(() => run(project, "worktree", "add", "--quiet", "-b", "mine", path));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await say("Fifth");
    expect(turns).toHaveLength(4);
  });

  it("is not a worktree in the middle of a rebase, made by an older Yume", async () => {
    const { mark: _mark, ...older } = daemon.store.getThread(thread.id)!.worktree!;
    const edit = (dir: string, text: string) => {
      writeFileSync(join(dir, "a.txt"), text);
      run(dir, "commit", "--quiet", "-am", text);
    };
    edit(path, "theirs");
    edit(project, "ours");
    expect(() => run(path, "rebase", "main")).toThrow();
    expect(run(path, "branch", "--show-current")).toBe("");
    daemon.store.updateThread(thread.id, { worktree: older });
    await say("Second");
    expect(turns).toEqual(["First", "Second"]);
  });

  it("gets neither a commit nor a push, and nothing is merged", async () => {
    commit(path, "done.txt");
    const remote = join(daemon.dir, "remote.git");
    run(daemon.dir, "init", "--quiet", "--bare", remote);
    replace(() => {
      const other = join(daemon.dir, "other");
      makeRepo(other);
      run(other, "remote", "add", "origin", remote);
      run(other, "worktree", "add", "--quiet", "-b", thread.worktree!.branch, path);
      // Something to push, under the names the thread knows.
      commit(path, "theirs.txt");
    });
    const before = [state(), run(project, "for-each-ref")];
    const { id: threadId } = thread;
    const lost = /not the worktree of this thread any more/;

    await expect(client.call("git.commit", { threadId, message: "Mine" })).rejects.toThrow(lost);
    await expect(client.call("git.commit", { threadId, message: "Mine", paths: ["a.txt"] })).rejects.toThrow(lost);
    await expect(client.call("git.pullRequest", { threadId })).rejects.toThrow(lost);
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(/Something else took the place/);
    expect([state(), run(project, "for-each-ref")]).toEqual(before);
    expect(run(remote, "for-each-ref")).toBe("");
  });

  it("gives its place back to the worktree once it is moved away", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    replace(() => makeRepo(path));
    await say("Second");
    renameSync(path, join(daemon.dir, "moved"));
    await say("Third");
    expect(turns).toEqual(["First", "Third"]);
    expect(daemon.store.getThread(thread.id)!.status).toBe("idle");
    expect(run(path, "branch", "--show-current")).toBe(thread.worktree!.branch);
  });
});
