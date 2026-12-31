import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveCommand } from "../src/providers/process.ts";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd: string, message: string) => {
  run(cwd, "add", "-A");
  run(cwd, "commit", "-qm", message);
  return run(cwd, "rev-parse", "HEAD");
};

describe("Git actions on the reviewed files", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let projectId: string;
  let first: string;

  const create = (workspace: "root" | "worktree") => client.call("threads.create", { projectId, providerId: "mock", workspace });
  const review = async (threadId: string) => {
    const { revision } = await client.call("git.status", { threadId });
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    return { threadId, expectedRevision: revision! };
  };

  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    repo = join(daemon.dir, "test repo");
    run(daemon.dir, "init", "-q", "-b", "main", repo);
    run(repo, "config", "user.name", "Test Author");
    run(repo, "config", "user.email", "test@example.com");
    run(repo, "config", "commit.gpgsign", "false");
    run(repo, "config", "core.autocrlf", "false");
    writeFileSync(join(repo, "a.txt"), "start\n");
    writeFileSync(join(repo, ".gitignore"), "private/\n");
    first = commit(repo, "Initial");
    projectId = (await client.call("projects.create", { name: "Review", path: repo })).id;
  });

  afterEach(async () => {
    client.ws.close();
    await daemon.stop();
  });

  it.skipIf(process.platform === "win32")("matches a path with a literal backslash across Files, Changes, Undo and Commit", async () => {
    const { id: threadId } = await create("root");
    const path = "lib\\hello.txt";
    const nested = "lib/hello.txt";
    mkdirSync(join(repo, "lib"));
    writeFileSync(join(repo, path), "shallow\n");
    writeFileSync(join(repo, nested), "deep\n");
    commit(repo, "Two names");
    writeFileSync(join(repo, path), "first edit\n");
    writeFileSync(join(repo, nested), "second edit\n");
    expect(await client.call("files.read", { threadId, path })).toMatchObject({ content: "first edit\n" });
    expect((await client.call("git.diff", { threadId, path })).diff).toContain("+first edit");
    await client.call("git.discard", { threadId, path });
    expect(readFileSync(join(repo, path), "utf8")).toBe("shallow\n");
    expect(readFileSync(join(repo, nested), "utf8")).toBe("second edit\n");
    writeFileSync(join(repo, path), "last edit\n");
    await client.call("git.commit", { threadId, paths: [path], message: "Only the shallow file" });
    expect(run(repo, "show", "HEAD:" + path)).toBe("last edit");
    expect(run(repo, "show", "HEAD:" + nested)).toBe("deep");
  });

  it("expires a discard when only file metadata and contents changed, even with the same diff counts", async () => {
    const { id } = await create("root");
    const file = join(repo, "a.txt");
    writeFileSync(file, "later\n");
    const params = await review(id);
    expect(await review(id)).toEqual(params);
    writeFileSync(file, "newer\n");
    utimesSync(file, 1700000000, 1700000000);
    await expect(client.call("git.discard", { ...params, path: "a.txt" })).rejects.toThrow(/review/i);
    expect(readFileSync(file, "utf8")).toBe("newer\n");
    await client.call("git.discard", { ...await review(id), path: "a.txt" });
    expect(readFileSync(file, "utf8")).toBe("start\n");
  });

  it("checks the branch name even when the new branch points to the same commit", async () => {
    const { id } = await create("root");
    writeFileSync(join(repo, "a.txt"), "edit\n");
    const params = await review(id);
    run(repo, "switch", "-qc", "experiment");
    await expect(client.call("git.discard", { ...params, path: "a.txt" })).rejects.toThrow(/review/i);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("edit\n");
  });

  it("does not commit an unseen staged version or disturb the index", async () => {
    const { id } = await create("root");
    writeFileSync(join(repo, "a.txt"), "edit\n");
    const params = await review(id);
    run(repo, "add", "a.txt");
    const message = "A new version";
    await expect(client.call("git.commit", { ...params, message })).rejects.toThrow(/review/i);
    expect(run(repo, "rev-parse", "HEAD")).toBe(first);
    expect(run(repo, "show", ":a.txt")).toBe("edit");
    expect(await client.call("git.commit", { ...await review(id), message })).toMatchObject({ files: 1 });
  });

  it("keeps a file that arrived between Undo all and confirmation", async () => {
    const { id, cwd } = await create("worktree");
    writeFileSync(join(cwd, "a.txt"), "edit\n");
    const params = await review(id);
    writeFileSync(join(cwd, "b.txt"), "another edit\n");
    await expect(client.call("git.discardAll", params)).rejects.toThrow(/review/i);
    expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("edit\n");
    expect(readFileSync(join(cwd, "b.txt"), "utf8")).toBe("another edit\n");
    await client.call("git.discardAll", await review(id));
    expect(existsSync(join(cwd, "b.txt"))).toBe(false);
    expect(run(cwd, "status", "--porcelain")).toBe("");
  });

  it("only lets one window act on a reviewed change", async () => {
    const { id } = await create("root");
    const other = await daemon.connect();
    try {
      writeFileSync(join(repo, "a.txt"), "edit\n");
      const params = { ...await review(id), path: "a.txt" };
      const attempts = await Promise.allSettled([client.call("git.discard", params), other.call("git.discard", params)]);
      expect(attempts.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("start\n");
    } finally {
      other.ws.close();
    }
  });

  it("uses the ignore rules in effect before Undo all, including untracked rules in a subfolder", async () => {
    const { id: threadId, cwd } = await create("worktree");
    writeFileSync(join(cwd, ".gitignore"), "private/\nkeys.local\n");
    writeFileSync(join(cwd, "keys.local"), "local data\n");
    mkdirSync(join(cwd, "features"));
    writeFileSync(join(cwd, "features", ".gitignore"), "saved\n");
    writeFileSync(join(cwd, "features", "saved"), "keep\n");
    writeFileSync(join(cwd, "features", "scratch"), "drop\n");
    await client.call("git.discardAll", { threadId });
    expect(readFileSync(join(cwd, ".gitignore"), "utf8")).toBe("private/\n");
    expect(readFileSync(join(cwd, "keys.local"), "utf8")).toBe("local data\n");
    expect(readFileSync(join(cwd, "features", "saved"), "utf8")).toBe("keep\n");
    expect(existsSync(join(cwd, "features", ".gitignore"))).toBe(false);
    expect(existsSync(join(cwd, "features", "scratch"))).toBe(false);
  });

  it("refuses Undo all before restoring a tracked name over an ignored folder", async () => {
    const { id: threadId, cwd } = await create("worktree");
    rmSync(join(cwd, "a.txt"));
    mkdirSync(join(cwd, "a.txt"));
    writeFileSync(join(cwd, ".gitignore"), "a.txt/\n");
    writeFileSync(join(cwd, "a.txt", "keep.txt"), "mine\n");
    writeFileSync(join(cwd, "new.txt"), "also mine\n");
    await expect(client.call("git.discardAll", { threadId })).rejects.toThrow(/would be lost/i);
    expect(readFileSync(join(cwd, "a.txt", "keep.txt"), "utf8")).toBe("mine\n");
    expect(readFileSync(join(cwd, "new.txt"), "utf8")).toBe("also mine\n");
    expect(readFileSync(join(cwd, ".gitignore"), "utf8")).toBe("a.txt/\n");
  });

  it("refuses Undo all when a previously removed file has an ignored replacement", async () => {
    const { id: threadId, cwd } = await create("worktree");
    run(cwd, "rm", "-q", "--cached", "a.txt");
    writeFileSync(join(cwd, ".gitignore"), "a.txt\n");
    writeFileSync(join(cwd, "a.txt"), "keep this\n");
    await expect(client.call("git.discardAll", { threadId })).rejects.toThrow(/would be lost/i);
    expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("keep this\n");
    expect(run(cwd, "diff", "--cached", "--name-only")).toBe("a.txt");
  });

  it("never undoes unchecked descendants when the selected name was a folder in HEAD", async () => {
    const { id: threadId } = await create("root");
    mkdirSync(join(repo, "item"));
    writeFileSync(join(repo, "item", "a"), "one\n");
    writeFileSync(join(repo, "item", "b"), "two\n");
    commit(repo, "Folder");
    rmSync(join(repo, "item"), { recursive: true });
    writeFileSync(join(repo, "item"), "replacement\n");
    run(repo, "add", "-A");
    const staged = run(repo, "diff", "--cached");
    await expect(client.call("git.discard", { threadId, path: "item" })).rejects.toThrow(/folder|together/i);
    expect(readFileSync(join(repo, "item"), "utf8")).toBe("replacement\n");
    expect(run(repo, "diff", "--cached")).toBe(staged);
  });

  it("can undo a staged file-to-folder replacement when every child was visible", async () => {
    const { id: threadId, cwd } = await create("worktree");
    run(cwd, "rm", "-q", "a.txt");
    mkdirSync(join(cwd, "a.txt"));
    writeFileSync(join(cwd, "a.txt", "first"), "staged\n");
    run(cwd, "add", "a.txt/first");
    writeFileSync(join(cwd, "a.txt", "second"), "visible\n");
    await client.call("git.discardAll", { threadId });
    expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("start\n");
    expect(run(cwd, "status", "--porcelain")).toBe("");
  });

  it("refuses a reset through an ignored file where a parent folder was", async () => {
    mkdirSync(join(repo, "item"));
    writeFileSync(join(repo, "item", "child"), "tracked\n");
    commit(repo, "Folder");
    const { id: threadId, cwd } = await create("worktree");
    rmSync(join(cwd, "item"), { recursive: true });
    writeFileSync(join(cwd, ".gitignore"), "item\n");
    writeFileSync(join(cwd, "item"), "hidden\n");
    await expect(client.call("git.discardAll", { threadId })).rejects.toThrow(/would be lost/i);
    expect(readFileSync(join(cwd, "item"), "utf8")).toBe("hidden\n");
  });

  it("reviews and merges the exact branch tips, even when both branches have namesake tags", async () => {
    run(repo, "tag", "main", first);
    const { id: threadId, cwd, worktree } = await create("worktree");
    expect(worktree?.baseRef).toBe("main");
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    const head = commit(cwd, "Thread");
    writeFileSync(join(repo, "outside.txt"), "project only\n");
    const baseHead = commit(repo, "Other work");
    run(repo, "tag", worktree!.branch, baseHead);
    const expected = { head, baseHead };
    const branch = await client.call("git.branch", { threadId });
    expect(branch).toMatchObject({ ...expected, ahead: 1, base: "main", branch: worktree!.branch });
    expect(branch.files?.map((f) => f.path)).toEqual(["a.txt"]);
    const patch = await client.call("git.diff", { threadId, committed: true, path: "a.txt" });
    expect(patch.beforeCommit).toBe(first);
    expect(patch.diff).toContain("+reviewed");
    expect(await client.call("git.merge", { threadId, expected })).toEqual({ base: "main", commits: 1 });
    expect(run(repo, "rev-parse", "HEAD^1")).toBe(baseHead);
    expect(run(repo, "rev-parse", "HEAD^2")).toBe(head);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("reviewed\n");
    expect(readFileSync(join(repo, "outside.txt"), "utf8")).toBe("project only\n");
  });

  it("rejects a merge and pull request if the worktree switches branches, even with no expected tips", async () => {
    const { id: threadId, cwd } = await create("worktree");
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    commit(cwd, "Thread");
    run(cwd, "switch", "-qc", "experiment");
    writeFileSync(join(cwd, "b.txt"), "not reviewed\n");
    commit(cwd, "Other branch");
    await expect(client.call("git.branch", { threadId })).rejects.toThrow(/experiment/);
    await expect(client.call("git.diff", { threadId, committed: true, path: "a.txt" })).rejects.toThrow(/experiment/);
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(/experiment/);
    await expect(client.call("git.pullRequest", { threadId })).rejects.toThrow(/experiment/);
    expect(run(repo, "rev-parse", "HEAD")).toBe(first);
    expect(readFileSync(join(cwd, "b.txt"), "utf8")).toBe("not reviewed\n");
  });

  it.each(["thread", "project"])("refuses a confirmed merge after a new %s commit", async (side) => {
    const { id: threadId, cwd } = await create("worktree");
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    const head = commit(cwd, "One commit");
    const expected = { head, baseHead: first };
    const target = side === "thread" ? cwd : repo;
    writeFileSync(join(target, "new.txt"), "not reviewed\n");
    const second = commit(target, "New commit");
    await expect(client.call("git.merge", { threadId, expected })).rejects.toThrow(/review/i);
    if (side === "thread") {
      await expect(client.call("git.pullRequest", { threadId, expectedHead: head })).rejects.toThrow(/review/i);
    }
    expect(run(repo, "rev-parse", "HEAD")).toBe(side === "thread" ? first : second);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("start\n");
  });

  it("can preview a detached starting point but will not merge into it", async () => {
    run(repo, "switch", "--detach", "-q");
    const { id: threadId, cwd } = await create("worktree");
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    const head = commit(cwd, "Thread");
    expect(await client.call("git.branch", { threadId })).toMatchObject({ head, baseHead: first, ahead: 1 });
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(/not a branch/);
    expect(run(repo, "rev-parse", "HEAD")).toBe(first);
  });

  it("does not overwrite an ignored file in the project when merging", async () => {
    const { id: threadId, cwd } = await create("worktree");
    for (const dir of [repo, cwd]) mkdirSync(join(dir, "private"));
    writeFileSync(join(repo, "private", "mine"), "personal\n");
    writeFileSync(join(cwd, "private", "mine"), "from the branch\n");
    run(cwd, "add", "-f", "private/mine");
    commit(cwd, "Track a private file");
    await expect(client.call("git.merge", { threadId })).rejects.toThrow();
    expect(readFileSync(join(repo, "private", "mine"), "utf8")).toBe("personal\n");
    expect(run(repo, "rev-parse", "HEAD")).toBe(first);
  });

  it("does not abort a project merge whose staged result matches HEAD", async () => {
    const { id: threadId, cwd } = await create("worktree");
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    commit(cwd, "Thread");
    run(repo, "switch", "-qc", "experiment");
    run(repo, "commit", "--allow-empty", "-qm", "Other work");
    run(repo, "switch", "-q", "main");
    run(repo, "merge", "--no-ff", "--no-commit", "experiment");
    const merging = run(repo, "rev-parse", "MERGE_HEAD");
    expect(run(repo, "status", "--porcelain")).toBe("");
    await expect(client.call("git.merge", { threadId })).rejects.toThrow(/in progress/i);
    expect(run(repo, "rev-parse", "MERGE_HEAD")).toBe(merging);
    expect(run(repo, "rev-parse", "HEAD")).toBe(first);
  });

  it.skipIf(process.platform === "win32")("pushes the reviewed object to a local bare remote and tracks the branch with a namesake tag", async () => {
    const { id: threadId, cwd, worktree } = await create("worktree");
    const remote = join(daemon.dir, "bare.git");
    run(daemon.dir, "init", "--bare", "-q", remote);
    run(repo, "remote", "add", "origin", remote);
    writeFileSync(join(cwd, "a.txt"), "reviewed\n");
    const expectedHead = commit(cwd, "Push me");
    run(repo, "tag", worktree!.branch, first);

    const bin = join(daemon.dir, "bin");
    mkdirSync(bin);
    const stub = join(bin, "gh");
    const url = "https://example.test/local-preview";
    writeFileSync(stub, "#!/bin/sh\necho " + url + "\n", { mode: 0o755 });
    vi.stubEnv("PATH", bin + ":" + process.env.PATH);
    vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
    try {
      expect(resolveCommand("gh")).toBe(stub);
      expect(await client.call("git.pullRequest", { threadId, expectedHead })).toEqual({ url, created: true });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(run(remote, "rev-parse", "refs/heads/" + worktree!.branch)).toBe(expectedHead);
    expect(run(remote, "tag", "--list")).toBe("");
    expect(run(cwd, "rev-parse", "--symbolic-full-name", "@{upstream}")).toBe("refs/remotes/origin/" + worktree!.branch);
  });
});
