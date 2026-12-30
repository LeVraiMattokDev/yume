import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rpcParamSchemas } from "@yume/protocol";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd: string, subject: string) => {
  run(cwd, "add", "-A");
  run(cwd, "commit", "-qm", subject);
  return run(cwd, "rev-parse", "HEAD");
};

/** Build a long history in one local process, including the empty commits. */
function addEmptyCommits(cwd: string, base: string, count: number) {
  let input = "";
  for (let i = 1; i <= count; i++) {
    const subject = `Empty ${i}`;
    input += `commit refs/heads/main\ncommitter Test <test@example.com> ${1700000000 + i} +0000\ndata ${subject.length}\n${subject}\n`;
    if (i === 1) input += `from ${base}\n`;
    input += "\n";
  }
  execFileSync("git", ["fast-import", "--quiet"], { cwd, input });
}

it("only takes a full Git object id for a historical diff or file list", () => {
  for (const method of ["git.commitFiles", "git.commitDiff"] as const) {
    const accepts = (commit: string) => rpcParamSchemas[method].safeParse({ threadId: "t", commit, path: "test.txt" }).success;
    for (const id of ["a".repeat(40), "f".repeat(64)]) expect(accepts(id)).toBe(true);
    for (const id of ["HEAD", "--all", "a".repeat(39), "0".repeat(41), "a".repeat(65), "g".repeat(40), "b".repeat(40) + "^"]) expect(accepts(id)).toBe(false);
  }
});

describe("commit history over the WebSocket", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let threadId: string;
  const thread = async (path: string, workspace: "worktree" | "root" = "root") => {
    const { id: projectId } = await client.call("projects.create", { name: "History", path });
    return client.call("threads.create", { projectId, providerId: "mock", workspace });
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
    threadId = (await thread(repo)).id;
  });
  afterEach(async () => {
    client.ws.close();
    await daemon.stop();
  });

  it("reads the initial commit, including an image, without touching the index or the working tree", async () => {
    expect(await client.call("git.log", { threadId })).toEqual([]);
    const png = Buffer.from([137, 80, 78, 71, 0, 1, 2]);
    writeFileSync(join(repo, "cover.png"), png);
    writeFileSync(join(repo, "one file.txt"), "hello\nworld\n");
    const hash = commit(repo, "First commit with spaces");
    writeFileSync(join(repo, "one file.txt"), "staged edit\n");
    run(repo, "add", "one file.txt");
    writeFileSync(join(repo, "one file.txt"), "working edit\n");
    writeFileSync(join(repo, "cover.png"), "different");
    const state = () => [run(repo, "rev-parse", "HEAD"), run(repo, "diff", "--cached"), run(repo, "diff")];
    const before = state();
    const params = { threadId, commit: hash };
    const timestamp = Number(run(repo, "show", "-s", "--format=%ct")) * 1000;
    expect(await client.call("git.log", { threadId })).toEqual([{ hash, timestamp, subject: "First commit with spaces", author: "Test Author" }]);
    expect(await client.call("git.commitFiles", params)).toEqual([
      { path: "cover.png", status: "added", staged: false, additions: 0, deletions: 0 },
      { path: "one file.txt", status: "added", staged: false, additions: 2, deletions: 0 },
    ]);
    const patch = await client.call("git.commitDiff", { ...params, path: "one file.txt" });
    expect(patch.diff).toContain("+hello\n+world");
    expect(patch.diff).not.toContain("edit");
    expect(await client.call("git.commitDiff", { ...params, path: "cover.png", images: true })).toMatchObject({
      binary: true, images: { after: `data:image/png;base64,${png.toString("base64")}` },
    });
    expect(state()).toEqual(before);
    expect(client.events.some((event) => event.type === "git.changed")).toBe(false);
  });

  it("follows a renamed file with spaces and takes pathspec characters literally", async () => {
    const oldPath = "old name.txt";
    const path = "new [a].txt";
    writeFileSync(join(repo, oldPath), "one\ntwo\nthree\nfour\n");
    writeFileSync(join(repo, "new a.txt"), "other\n");
    commit(repo, "Start");
    run(repo, "mv", oldPath, path);
    writeFileSync(join(repo, path), "one\ntwo\nthree\nfive\n");
    writeFileSync(join(repo, "new a.txt"), "unrelated\n");
    const params = { threadId, commit: commit(repo, "Rename") };
    expect(await client.call("git.commitFiles", params)).toContainEqual({ path, oldPath, status: "renamed", staged: false, additions: 1, deletions: 1 });
    const { diff } = await client.call("git.commitDiff", { ...params, path, oldPath });
    expect(diff).toContain("rename from old name.txt");
    expect(diff).toContain("-four\n+five");
    expect(diff).not.toContain("unrelated");
    await expect(client.call("git.commitDiff", { ...params, path, oldPath: "new a.txt" })).rejects.toThrow();
  });

  it.skipIf(process.platform === "win32")("keeps line breaks in names when matching line counts", async () => {
    const path = "line\nbreak.txt";
    writeFileSync(join(repo, path), "one\ntwo\n");
    const hash = commit(repo, "Unusual name");
    expect(await client.call("git.commitFiles", { threadId, commit: hash })).toMatchObject([{ path, additions: 2 }]);
  });

  it("compares merges to their first parent and refuses unrelated ids and revision syntax", async () => {
    writeFileSync(join(repo, "root.txt"), "start\n");
    commit(repo, "Start");
    run(repo, "switch", "-qc", "feature");
    writeFileSync(join(repo, "feature.txt"), "feature\n");
    const feature = commit(repo, "Feature");
    run(repo, "switch", "-q", "main");
    writeFileSync(join(repo, "main.txt"), "main\n");
    commit(repo, "Main");
    await expect(client.call("git.commitFiles", { threadId, commit: feature })).rejects.toThrow();
    run(repo, "merge", "--no-ff", "-qm", "Merge feature", "feature");
    const merge = run(repo, "rev-parse", "HEAD");
    expect(await client.call("git.commitFiles", { threadId, commit: merge })).toMatchObject([{ path: "feature.txt", status: "added" }]);
    expect((await client.call("git.commitDiff", { threadId, commit: merge, path: "feature.txt" })).diff).toContain("+feature");
    expect(await client.call("git.commitFiles", { threadId, commit: feature })).toMatchObject([{ path: "feature.txt" }]);
    run(repo, "tag", "-a", "note", "-m", "Annotated tag");
    for (const id of ["HEAD", merge.slice(0, 8), "0".repeat(40), run(repo, "rev-parse", "note"), run(repo, "rev-parse", "HEAD^{tree}")]) {
      await expect(client.call("git.commitDiff", { threadId, commit: id, path: "feature.txt" })).rejects.toThrow();
    }
  });

  it("limits the log and both sides of renames to the project folder", async () => {
    const folder = join(repo, "my app");
    mkdirSync(folder);
    writeFileSync(join(folder, "file.txt"), "inside\n");
    writeFileSync(join(repo, "outside.txt"), "outside\n");
    const initial = commit(repo, "Both");
    writeFileSync(join(repo, "elsewhere.txt"), "other\n");
    commit(repo, "Elsewhere only");
    run(repo, "mv", "outside.txt", "my app/moved.txt");
    const moved = commit(repo, "Move into the project");
    const path = "my app/moved.txt";
    for (const workspace of ["root", "worktree"] as const) {
      const { id } = await thread(folder, workspace);
      expect((await client.call("git.log", { threadId: id })).map((entry) => entry.hash)).toEqual([moved, initial]);
      expect(await client.call("git.commitFiles", { threadId: id, commit: initial })).toMatchObject([{ path: "my app/file.txt" }]);
      expect(await client.call("git.commitFiles", { threadId: id, commit: moved })).toEqual([{ path, status: "added", staged: false, additions: 1, deletions: 0 }]);
      const params = { threadId: id, commit: moved, path };
      expect((await client.call("git.commitDiff", params)).diff).toContain("+outside");
      for (const bad of ["outside.txt", "my app/../outside.txt", ".", "/absolute", "my app", "my app/file.txt", "my app/\0bad"]) {
        await expect(client.call("git.commitDiff", { ...params, path: bad })).rejects.toThrow();
      }
      await expect(client.call("git.commitDiff", { ...params, oldPath: "outside.txt" })).rejects.toThrow();
    }
  });

  it("uses the thread's own worktree, then its retained branch after archival", async () => {
    writeFileSync(join(repo, "root.txt"), "start\n");
    const initial = commit(repo, "Start");
    const work = await thread(repo, "worktree");
    writeFileSync(join(work.cwd, "extra.txt"), "branch\n");
    const extra = commit(work.cwd, "Worktree only");
    const check = async () => {
      const params = { threadId: work.id, commit: extra };
      expect((await client.call("git.log", { threadId: work.id })).map((entry) => entry.hash)).toEqual([extra, initial]);
      expect(await client.call("git.commitFiles", params)).toMatchObject([{ path: "extra.txt" }]);
      expect((await client.call("git.commitDiff", { ...params, path: "extra.txt" })).diff).toContain("+branch");
    };
    await check();
    await client.call("threads.settle", { threadId: work.id, removeWorktree: true });
    await check();
    expect(existsSync(work.cwd)).toBe(false);
    expect((await client.call("git.log", { threadId })).map((entry) => entry.hash)).toEqual([initial]);
    run(repo, "branch", "-D", work.worktree!.branch);
    await expect(client.call("git.log", { threadId: work.id })).rejects.toThrow(/branch is no longer available/);
  });

  it("never reads the history of a repository that replaced the worktree", async () => {
    writeFileSync(join(repo, "root.txt"), "start\n");
    commit(repo, "Start");
    const work = await thread(repo, "worktree");
    renameSync(work.cwd, work.cwd + "-aside");
    run(daemon.dir, "init", "-q", "-b", "main", work.cwd);
    await expect(client.call("git.log", { threadId: work.id })).rejects.toThrow(/no longer the thread's worktree/);
  });

  it("uses the full object id of a SHA-256 repository, including on a detached HEAD", async () => {
    const folder = join(daemon.dir, "long ids");
    run(daemon.dir, "init", "-q", "-b", "main", "--object-format=sha256", folder);
    run(folder, "config", "user.name", "Test Author");
    run(folder, "config", "user.email", "test@example.com");
    run(folder, "config", "commit.gpgsign", "false");
    const { id } = await thread(folder);
    writeFileSync(join(folder, "gone.txt"), "first\n");
    const first = commit(folder, "Initial");
    run(folder, "rm", "gone.txt");
    const last = commit(folder, "Remove");
    const params = { threadId: id, commit: last };
    expect(last).toHaveLength(64);
    expect(await client.call("git.commitFiles", params)).toMatchObject([{ path: "gone.txt", status: "deleted", deletions: 1 }]);
    await expect(client.call("git.commitFiles", { threadId: id, commit: last.slice(0, 40) })).rejects.toThrow();
    run(folder, "switch", "-q", "--detach", first);
    expect(await client.call("git.log", { threadId: id })).toMatchObject([{ hash: first }]);
    await expect(client.call("git.commitFiles", params)).rejects.toThrow();
  });

  it("caps the history and each preview and reports a non-repository", async () => {
    const other = await thread(daemon.dir);
    await expect(client.call("git.log", { threadId: other.id })).rejects.toThrow(/not a git repository/i);
    const path = "long.txt";
    writeFileSync(join(repo, path), "many lines\n".repeat(50_000));
    const initial = commit(repo, "Large file");
    addEmptyCommits(repo, initial, 100);
    const log = await client.call("git.log", { threadId });
    expect(log).toHaveLength(100);
    expect(log[0]?.subject).toBe("Empty 100");
    expect(log.at(-1)?.subject).toBe("Empty 1");
    expect(await client.call("git.commitFiles", { threadId, commit: log[0]!.hash })).toEqual([]);
    const diff = await client.call("git.commitDiff", { threadId, commit: initial, path });
    expect(diff.truncated).toBe(true);
    expect(Buffer.byteLength(diff.diff)).toBeLessThanOrEqual(400_000);
    expect(diff.diff.endsWith("\n")).toBe(true);
  }, 20_000);

  it("reports an oversized change list instead of showing an incomplete one", async () => {
    const files = Array.from({ length: 5001 }, (_, i) => `M 100644 :1 file-${i}\n`).join("");
    const input = `blob\nmark :1\ndata 1\nx\ncommit refs/heads/main\ncommitter Test <test@example.com> 1700000000 +0000\ndata 5\nLarge\n${files}\n`;
    execFileSync("git", ["fast-import", "--quiet"], { cwd: repo, input });
    const hash = run(repo, "rev-parse", "HEAD");
    await expect(client.call("git.commitFiles", { threadId, commit: hash })).rejects.toThrow(/too many files/);
  });
});
