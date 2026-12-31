import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
});
