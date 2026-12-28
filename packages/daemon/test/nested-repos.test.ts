import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

const USER = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "protocol.file.allow=always"];
const run = (cwd: string, ...args: string[]) => execFileSync("git", [...USER, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Commits a new file. */
function commit(dir: string, name: string) {
  writeFileSync(join(dir, name), `${name}\n`);
  run(dir, "add", name);
  run(dir, "commit", "--quiet", "-m", name);
}

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  run(dir, "init", "--quiet", "--initial-branch=main");
  commit(dir, "first.txt");
}

describe("archiving a thread with its worktree, where another repository was made", () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let repo: string;
  let library: string;
  let threadId: string;
  let path: string;
  let branch: string;
  beforeEach(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    repo = join(daemon.dir, "repo");
    library = join(daemon.dir, "library");
    makeRepo(repo);
    makeRepo(library);
    run(repo, "config", "user.name", "Test");
    run(repo, "config", "user.email", "test@example.com");
    mkdirSync(join(repo, "docs"));
    writeFileSync(join(repo, ".gitignore"), "tmp/\n");
    run(repo, "add", ".gitignore");
    commit(repo, "docs/guide.md");
    await newThread();
  });
  afterEach(async () => {
    client.ws.close();
    await daemon.stop();
  }, 30_000);

  async function newThread() {
    const projectId = daemon.store.listProjects().find((p) => p.path === repo)?.id ?? (await client.call("projects.create", { name: "p", path: repo })).id;
    const thread = await client.call("threads.create", { projectId, providerId: "mock", model: "cloud", mode: "full-access", title: "Lanterns", workspace: "worktree" });
    threadId = thread.id;
    ({ path, branch } = thread.worktree!);
  }
  const archive = () => client.call("threads.settle", { threadId, removeWorktree: true });
  /** Refused by its name, with nothing committed nor archived. */
  async function expectRefused(name: string) {
    const head = run(repo, "rev-parse", branch);
    writeFileSync(join(path, "draft.txt"), "draft\n");
    const refusal = await archive().then(() => "archived", (err: Error) => err.message);
    expect(refusal).toContain(`holds another git repository with work that is nowhere else: ${name}. `);
    expect(daemon.store.getThread(threadId)).toMatchObject({ archivedAt: null, cwd: path });
    expect(run(repo, "rev-parse", branch)).toBe(head);
    expect(existsSync(join(path, "draft.txt"))).toBe(true);
  }
  async function expectArchived() {
    await archive();
    expect(existsSync(path)).toBe(false);
  }

  it.each([
    ["in a new folder", "tools/made"],
    ["in a folder of the project", "docs"],
    ["in a folder git ignores", "tmp/made"],
  ])("refuses, and keeps its commits: one made %s", async (_where, name) => {
    makeRepo(join(path, name));
    const made = run(join(path, name), "rev-parse", "HEAD");
    await expectRefused(name);
    expect(run(join(path, name), "rev-parse", "HEAD")).toBe(made);
    expect(readFileSync(join(path, name, "first.txt"), "utf8")).toBe("first.txt\n");

    // Nothing of it is in the way once it is moved out, or here deleted.
    rmSync(join(path, name, ".git"), { recursive: true, force: true });
    await expectArchived();
  });

  it("refuses a clone until its commits are pushed", async () => {
    const clone = join(path, "clone");
    run(path, "clone", "--quiet", library, "clone");
    commit(clone, "mine.txt");
    await expectRefused("clone");
    run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    await expectArchived();
  });

  it("refuses commits that are on no branch, or put away", async () => {
    run(path, "clone", "--quiet", library, "loose");
    run(path, "clone", "--quiet", library, "stashed");
    run(join(path, "loose"), "switch", "--quiet", "--detach");
    commit(join(path, "loose"), "mine.txt");
    writeFileSync(join(path, "stashed", "first.txt"), "changed\n");
    run(join(path, "stashed"), "stash", "--quiet");
    await expectRefused("loose, stashed");
  });

  it("refuses changes in a clone, but for one git ignores", async () => {
    run(path, "clone", "--quiet", library, "tmp/clone");
    writeFileSync(join(path, "tmp", "clone", "new.txt"), "new\n");
    run(path, "clone", "--quiet", library, "clone");
    writeFileSync(join(path, "clone", "new.txt"), "new\n");
    await expectRefused("clone");
    rmSync(join(path, "clone", "new.txt"));
    await expectArchived();
  });

  it("removes a clone of a tag that no branch has, and another worktree of the project", async () => {
    run(library, "switch", "--quiet", "-c", "release");
    commit(library, "release.txt");
    run(library, "tag", "v1");
    run(library, "switch", "--quiet", "main");
    run(library, "branch", "--quiet", "-D", "release");
    run(path, "clone", "--quiet", "--branch", "v1", library, "tmp/tagged");
    run(path, "worktree", "add", "--quiet", "-b", "side", "tmp/side");
    commit(join(path, "tmp", "side"), "side.txt");
    await expectArchived();
    expect(run(repo, "show", "side:side.txt")).toBe("side.txt");
  });

  it("removes a submodule at the commit the project asks for, and refuses one with new commits", async () => {
    // On no branch of the library: only the project names this commit.
    commit(library, "old.txt");
    run(repo, "submodule", "--quiet", "add", library, "lib");
    run(repo, "commit", "--quiet", "-m", "lib");
    run(library, "config", "uploadpack.allowAnySHA1InWant", "true");
    run(library, "reset", "--quiet", "--hard", "HEAD~1");
    const update = () => run(path, "submodule", "--quiet", "update", "--init");
    await newThread();
    update();
    await expectArchived();

    await newThread();
    update();
    commit(join(path, "lib"), "mine.txt");
    await expectRefused("lib");
  });
});
