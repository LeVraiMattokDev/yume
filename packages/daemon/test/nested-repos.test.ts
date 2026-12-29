import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";
import { canLinkFiles } from "./fixtures/links.ts";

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
    expect(refusal).toContain(`holds another git repository with work that Yume finds nowhere else: ${name}. `);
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

  it("refuses clones that only have their commits from each other", async () => {
    run(path, "clone", "--quiet", library, "one");
    commit(join(path, "one"), "mine.txt");
    run(path, "clone", "--quiet", "one", "two");
    run(join(path, "one"), "remote", "add", "two", "../two");
    run(join(path, "one"), "fetch", "--quiet", "two");
    await expectRefused("one, two");
    run(join(path, "one"), "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    run(join(path, "two"), "remote", "add", "library", library);
    await expectArchived();
  });

  it.each([
    ["borrows its objects from the worktree", ["clone", "--quiet", "--shared", "--bare"]],
    ["is a worktree of the clone itself", ["worktree", "add", "--quiet", "--detach"]],
  ])("refuses a clone whose remote is outside, but %s", async (_what, make) => {
    const clone = join(path, "clone");
    const outside = join(daemon.dir, "outside");
    run(path, "clone", "--quiet", library, "clone");
    commit(clone, "mine.txt");
    if (make[0] === "clone") run(clone, ...make, clone, outside);
    else run(clone, ...make, outside);
    run(clone, "remote", "set-url", "origin", outside);
    await expectRefused("clone");
  });

  describe("whose remote is outside, but has a part of itself behind a link", () => {
    let clone: string;
    let outside: string;
    beforeEach(() => {
      clone = join(path, "clone");
      outside = join(daemon.dir, "outside");
      run(path, "clone", "--quiet", library, "clone");
      commit(clone, "mine.txt");
      run(path, "clone", "--quiet", "--bare", "clone", outside);
      run(clone, "remote", "set-url", "origin", outside);
      run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    });

    /** Moves a part of the remote to another folder, with a link in its place. */
    function moveOut(part: string, to: string, through = to) {
      mkdirSync(dirname(to), { recursive: true });
      renameSync(join(outside, part), to);
      if (through !== to) symlinkSync(to, through, "junction");
      symlinkSync(through, join(outside, part), part === "packed-refs" ? "file" : "junction");
      expect(run(clone, "ls-remote", "origin", "mine")).toContain(run(clone, "rev-parse", "HEAD"));
    }

    it.each(["objects", "objects/pack", "refs", "refs/heads"])("refuses it when the link of its %s leads into the worktree", async (part) => {
      if (part === "objects/pack") run(outside, "--git-dir=.", "repack", "--quiet", "-a", "-d");
      moveOut(part, join(clone, ".git", "kept"));
      await expectRefused("clone");
      run(clone, "remote", "set-url", "origin", library);
      run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
      await expectArchived();
    });

    it.runIf(canLinkFiles)("refuses it when its list of refs is a link into the worktree", async () => {
      run(outside, "--git-dir=.", "pack-refs", "--all");
      moveOut("packed-refs", join(clone, ".git", "kept"));
      await expectRefused("clone");
    });

    it("refuses it when a link of a link, or of a repository it borrows from, leads there", async () => {
      moveOut("objects", join(daemon.dir, "store", "objects"));
      run(daemon.dir, "clone", "--quiet", "--shared", "--bare", outside, "borrower");
      run(clone, "remote", "set-url", "origin", join(daemon.dir, "borrower"));
      renameSync(join(daemon.dir, "store", "objects"), join(clone, ".git", "kept"));
      symlinkSync(join(clone, ".git", "kept"), join(daemon.dir, "store", "objects"), "junction");
      await expectRefused("clone");
    });

    it("refuses it when the link only passes through the worktree", async () => {
      moveOut("objects", join(daemon.dir, "store", "objects"), join(clone, ".git", "hop"));
      await expectRefused("clone");
    });

    it("removes it when the link leads to a folder that stays, even one with a link back to itself", async () => {
      moveOut("objects", join(daemon.dir, "store", "objects"));
      symlinkSync(join(outside, "objects"), join(daemon.dir, "store", "objects", "self"), "junction");
      await expectArchived();
      expect(run(outside, "--git-dir=.", "log", "-1", "--format=%s", "mine")).toBe("mine.txt");
    });
  });

  it("refuses a clone whose remote is outside, but left files for later in the clone itself", async () => {
    const clone = join(path, "clone");
    const outside = join(daemon.dir, "outside");
    run(path, "clone", "--quiet", library, "clone");
    commit(clone, "mine.txt");
    run(clone, "config", "uploadpack.allowFilter", "true");
    run(path, "clone", "--quiet", "--bare", "--filter=blob:none", pathToFileURL(clone).href, outside);
    run(clone, "remote", "set-url", "origin", outside);
    await expectRefused("clone");
  });

  it.each([
    ["deleted", () => run(library, "branch", "--quiet", "-D", "mine")],
    ["rewrote", () => run(library, "branch", "--quiet", "--force", "mine", "main")],
  ])("refuses commits whose branch the remote %s since they were pushed", async (_what, change) => {
    const clone = join(path, "clone");
    run(path, "clone", "--quiet", library, "clone");
    commit(clone, "mine.txt");
    run(clone, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    change();
    expect(run(clone, "rev-list", "--all", "--not", "--remotes")).toBe("");
    await expectRefused("clone");
    run(clone, "push", "--quiet", "--force", "origin", "HEAD:refs/heads/mine");
    await expectArchived();
  });

  it("removes clones whose remote only moved on, one without its history included", async () => {
    commit(library, "second.txt");
    run(path, "clone", "--quiet", library, "clone");
    run(path, "clone", "--quiet", "--depth=1", `file://${library}`, "shallow");
    commit(library, "third.txt");
    commit(library, "fourth.txt");
    commit(join(path, "shallow"), "mine.txt");
    await expectRefused("shallow");
    run(join(path, "shallow"), "reset", "--quiet", "--hard", "HEAD~1");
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

  it.each([
    ["", "clone"],
    [" in a folder the project ignores", "tmp/clone"],
  ])("refuses edits and new files in a clone%s, but not what the clone ignores", async (_where, name) => {
    const clone = join(path, name);
    run(path, "clone", "--quiet", library, name);
    writeFileSync(join(clone, "first.txt"), "changed\n");
    await expectRefused(name);
    run(clone, "checkout", "--quiet", "first.txt");
    writeFileSync(join(clone, "new.txt"), "new\n");
    await expectRefused(name);
    writeFileSync(join(clone, ".git", "info", "exclude"), "new.txt\n");
    await expectArchived();
  });

  it("refuses changes in a clone that has another worktree, looked into before it", async () => {
    run(path, "clone", "--quiet", library, "clone");
    run(join(path, "clone"), "worktree", "add", "--quiet", "-b", "side", "../a-side");
    writeFileSync(join(path, "clone", "first.txt"), "changed\n");
    await expectRefused("clone");
  });

  it("refuses commits that only a local tag holds, until the tag is pushed", async () => {
    run(path, "clone", "--quiet", library, "tmp/clone");
    const clone = join(path, "tmp", "clone");
    run(clone, "switch", "--quiet", "--detach");
    commit(clone, "mine.txt");
    run(clone, "tag", "mine");
    await expectRefused("tmp/clone");
    // Out of sight on its branch again: only the tag leads to the commit.
    run(clone, "switch", "--quiet", "main");
    await expectRefused("tmp/clone");
    run(clone, "push", "--quiet", "origin", "mine");
    await expectArchived();
  });

  it("refuses a tag while its remote does not answer, or would go too", async () => {
    run(library, "switch", "--quiet", "--detach");
    commit(library, "release.txt");
    run(library, "tag", "v1");
    run(library, "switch", "--quiet", "main");
    run(path, "clone", "--quiet", "--branch", "v1", library, "tmp/tagged");
    renameSync(library, `${library}-moved`);
    await expectRefused("tmp/tagged");
    renameSync(`${library}-moved`, join(path, "tmp", "library"));
    run(join(path, "tmp", "tagged"), "remote", "set-url", "origin", "../library");
    await expectRefused("tmp/library, tmp/tagged");
    renameSync(join(path, "tmp", "library"), library);
    run(join(path, "tmp", "tagged"), "remote", "set-url", "origin", library);
    await expectArchived();
  });

  it.each([
    ["in a new folder", "made.git"],
    ["in a folder git ignores", "tmp/made.git"],
  ])("refuses a bare repository %s until its commits are pushed", async (_where, name) => {
    const bare = join(path, name);
    run(path, "init", "--quiet", "--bare", "--initial-branch=main", name);
    run(library, "push", "--quiet", bare, "main");
    await expectRefused(name);
    run(bare, "--git-dir=.", "remote", "add", "origin", library);
    await expectArchived();
  });

  it("refuses one that a hook makes in a folder git ignores while the changes are saved", async () => {
    const hook = `#!/bin/sh
unset $(git rev-parse --local-env-vars)
git init --quiet tmp/late
git -C tmp/late -c user.name=Test -c user.email=test@example.com commit --quiet --allow-empty -m late
`;
    writeFileSync(join(repo, ".git", "hooks", "post-commit"), hook, { mode: 0o755 });
    writeFileSync(join(path, "draft.txt"), "draft\n");
    await expect(archive()).rejects.toThrow(/another git repository with work that Yume finds nowhere else: tmp\/late\./);
    expect(daemon.store.getThread(threadId)).toMatchObject({ archivedAt: null, cwd: path });
    expect(run(repo, "show", `${branch}:draft.txt`)).toBe("draft");
    expect(run(join(path, "tmp", "late"), "log", "--format=%s")).toBe("late");
  });

  it("removes a bare repository without commits, and one whose files the project keeps", async () => {
    run(repo, "clone", "--quiet", "--bare", library, "docs/sample.git");
    run(join(repo, "docs", "sample.git"), "--git-dir=.", "remote", "remove", "origin");
    // Git keeps no empty folder.
    writeFileSync(join(repo, "docs", "sample.git", "refs", ".gitkeep"), "");
    // Nor the files of a repository as they are, if it may change the ends of their lines.
    run(repo, "config", "core.autocrlf", "false");
    run(repo, "add", "docs");
    run(repo, "commit", "--quiet", "-m", "sample");
    await newThread();
    expect(existsSync(join(path, "docs", "sample.git", "HEAD"))).toBe(true);
    run(path, "init", "--quiet", "--bare", "tmp/empty.git");
    await expectArchived();

    await newThread();
    commit(library, "more.txt");
    run(library, "push", "--quiet", join(path, "docs", "sample.git"), "HEAD:refs/heads/new");
    await expectRefused("docs/sample.git");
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

  it("refuses another worktree of the project whose commits are on no branch, until they are", async () => {
    const side = join(path, "tmp", "side");
    run(path, "worktree", "add", "--quiet", "--detach", "tmp/side");
    commit(side, "side.txt");
    const made = run(side, "rev-parse", "HEAD");
    await expectRefused(`tmp/side (a worktree with commits on no branch: "git branch <name> ${made.slice(0, 12)}" keeps them)`);
    expect(run(side, "rev-parse", "HEAD")).toBe(made);
    run(repo, "branch", "kept", made);
    await expectArchived();
    expect(run(repo, "show", "kept:side.txt")).toBe("side.txt");
  });

  it("refuses the submodule of another worktree of the project until its commits are pushed", async () => {
    run(repo, "submodule", "--quiet", "add", library, "lib");
    run(repo, "commit", "--quiet", "-m", "lib");
    run(path, "worktree", "add", "--quiet", "-b", "side", "tmp/side", "main");
    run(join(path, "tmp", "side"), "submodule", "--quiet", "update", "--init");
    const lib = join(path, "tmp", "side", "lib");
    commit(lib, "mine.txt");
    run(join(path, "tmp", "side"), "commit", "--quiet", "-am", "mine");
    await expectRefused("tmp/side/lib");
    run(lib, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    await expectArchived();
    // Git no longer takes the branch for one in use.
    run(repo, "switch", "--quiet", "side");
  });

  describe("once its folder was deleted by hand", () => {
    const deleteByHand = () => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    /** A submodule in the worktree, with a commit of its own. Answers where git keeps it. */
    async function withSubmodule() {
      run(repo, "submodule", "--quiet", "add", library, "lib");
      run(repo, "commit", "--quiet", "-m", "lib");
      await newThread();
      run(path, "submodule", "--quiet", "update", "--init");
      commit(join(path, "lib"), "mine.txt");
      return realpathSync.native(run(join(path, "lib"), "rev-parse", "--absolute-git-dir"));
    }
    const inStore = (kept: string, ...args: string[]) => run(kept, "--git-dir=.", "--work-tree=.", ...args);

    it("refuses while git keeps commits of a submodule, and does not make it again over them", async () => {
      const kept = await withSubmodule();
      deleteByHand();
      const reason = `is gone, but git still keeps work for it that Yume finds nowhere else: lib (a submodule without its folder, kept in ${kept}). `;
      await expect(archive()).rejects.toThrow(reason);
      expect(daemon.store.getThread(threadId)).toMatchObject({ archivedAt: null, cwd: path });

      await client.call("threads.settle", { threadId, removeWorktree: false });
      await expect(client.call("threads.update", { threadId, archived: false })).rejects.toThrow(reason);
      expect(daemon.store.getThread(threadId)!.archivedAt).not.toBeNull();
      expect(inStore(kept, "log", "-1", "--format=%s")).toBe("mine.txt");

      inStore(kept, "push", "--quiet", "origin", "HEAD:refs/heads/mine");
      await client.call("threads.update", { threadId, archived: false });
      expect(existsSync(join(path, ".git"))).toBe(true);
      await expectArchived();
    });

    it("leaves them there when another thread is archived with its worktree", async () => {
      const kept = await withSubmodule();
      deleteByHand();
      await newThread();
      await expectArchived();
      expect(inStore(kept, "log", "-1", "--format=%s")).toBe("mine.txt");
    });

    it("refuses commits that only it, or another worktree in it, leads to", async () => {
      run(path, "worktree", "add", "--quiet", "--detach", "tmp/side");
      commit(join(path, "tmp", "side"), "side.txt");
      run(path, "switch", "--quiet", "--detach");
      commit(path, "mine.txt");
      const [side, mine] = [join(path, "tmp", "side"), path].map((dir) => run(dir, "rev-parse", "HEAD"));
      deleteByHand();
      const refusal = await archive().then(() => "archived", (err: Error) => err.message);
      for (const made of [side, mine]) expect(refusal).toContain(`"git branch <name> ${made!.slice(0, 12)}" keeps them`);
      run(repo, "branch", "side", side!);
      run(repo, "branch", "mine", mine!);
      await expectArchived();
      expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
    });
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

  it("refuses new commits of a submodule even once the branch of the project asks for them", async () => {
    run(repo, "submodule", "--quiet", "add", library, "lib");
    run(repo, "commit", "--quiet", "-m", "lib");
    await newThread();
    run(path, "submodule", "--quiet", "update", "--init");
    commit(join(path, "lib"), "mine.txt");
    run(path, "commit", "--quiet", "--all", "-m", "newer lib");
    run(repo, "merge", "--quiet", branch);
    await expectRefused("lib");
    run(join(path, "lib"), "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    await expectArchived();
  });

  it.each([
    ["taken out by git", () => run(path, "submodule", "--quiet", "deinit", "--force", "lib")],
    ["deleted", () => rmSync(join(path, "lib"), { recursive: true, force: true })],
  ])("refuses commits of a submodule whose folder was %s", async (_how, takeOut) => {
    commit(library, "old.txt");
    run(repo, "submodule", "--quiet", "add", library, "lib");
    run(repo, "commit", "--quiet", "-m", "lib");
    // On no branch of the library: only the project names this commit.
    run(library, "reset", "--quiet", "--hard", "HEAD~1");
    const update = () => run(path, "submodule", "--quiet", "update", "--init");
    await newThread();
    update();
    // As cloned, it still follows the branch: nothing but the commit the project asks for is left of it.
    takeOut();
    await expectArchived();

    await newThread();
    update();
    const kept = realpathSync.native(run(join(path, "lib"), "rev-parse", "--absolute-git-dir"));
    commit(join(path, "lib"), "mine.txt");
    takeOut();
    await expectRefused(`lib (a submodule without its folder, kept in ${kept})`);
    run(kept, "--git-dir=.", "--work-tree=.", "push", "--quiet", "origin", "HEAD:refs/heads/mine");
    await expectArchived();
  });
});
