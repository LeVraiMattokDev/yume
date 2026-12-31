import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comparison, DaemonEvent, Thread } from "@yume/protocol";
import { CompareService } from "../src/compare.ts";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { ProviderAdapter } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * An agent whose model is its script: "write <file> <text>", "commit" (as agents do on their own),
 * "fail", or "hang" until stopped. A later message is a script too.
 */
const scripted: ProviderAdapter = {
  descriptor: { id: "sc", label: "Scripted", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: false, images: false } },
  detect: async () => ({ state: "ready" }),
  async runTurn(ctx) {
    for (const step of (ctx.sessionId ? ctx.prompt : ctx.model!).split("; ")) {
      const [op, file, ...rest] = step.split(" ");
      if (op === "write") writeFileSync(join(ctx.cwd, file!), rest.join(" ") + "\n");
      if (op === "commit") {
        run(ctx.cwd, "add", ".");
        run(ctx.cwd, "commit", "-q", "-m", "by the agent");
      }
      if (op === "fail") throw new Error("no credit left");
      if (op === "hang" && !ctx.signal.aborted) await new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => resolve(), { once: true }));
    }
    ctx.emit({ type: "session", sessionId: `sc-${ctx.threadId}` });
    ctx.emit({ type: "text", text: "done" });
  },
};

describe("compare", () => {
  let dir: string;
  let repo: string;
  let sqlite: ReturnType<typeof openDb>["sqlite"];
  let store: Store;
  let turns: TurnRunner;
  let threads: ThreadService;
  let compare: CompareService;
  let bus: EventBus;
  let projectId: string;
  let events: DaemonEvent[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-compare-"));
    repo = join(dir, "repo");
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    for (const [key, value] of [["core.autocrlf", "false"], ["commit.gpgsign", "false"], ["user.name", "t"], ["user.email", "t@t"]]) run(repo, "config", key!, value!);
    writeFileSync(join(repo, "app.ts"), "one\n");
    run(repo, "add", ".");
    run(repo, "commit", "-q", "-m", "init");

    const opened = openDb(join(dir, "db.sqlite"));
    sqlite = opened.sqlite;
    store = new Store(opened.db);
    const providers = new ProviderRegistry();
    providers.register(scripted);
    bus = new EventBus();
    events = [];
    bus.on("event", (e) => events.push(e));
    turns = new TurnRunner(store, providers, bus, { dataDir: dir });
    threads = new ThreadService({ store, providers, turns, terminals: new TerminalManager(bus), bus, settings: new SettingsService(store), dataDir: dir });
    compare = new CompareService({ store, turns, threads, bus });
    projectId = store.createProject({ name: "p", path: repo }).id;
  });
  afterEach(() => {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Starts one contender per script and waits for their turns, but for the ones that hang. */
  async function start(...scripts: string[]): Promise<Comparison> {
    const comparison = await compare.start({ projectId, title: "Try it", text: "go", contenders: scripts.map((model) => ({ providerId: "sc", model, effort: null })) });
    await Promise.all(comparison.threadIds.filter((_, i) => !scripts[i]!.includes("hang")).map((id) => turns.waitForIdle(id)));
    return comparison;
  }
  const thread = (id: string) => store.getThread(id) as Thread & { worktree: NonNullable<Thread["worktree"]> };
  const branches = () => run(repo, "branch", "--list", "yume/*", "--format=%(refname:short)").split("\n").filter(Boolean);
  const read = (file: string) => readFileSync(join(repo, file), "utf8");
  const saved = () => compare.list()[0];

  it("gives every contender its own worktree on the same commit, and the same message", async () => {
    const c = await start("write a.txt from-a", "write b.txt from-b", "write a.txt other");
    expect(c.threadIds).toHaveLength(3);
    expect(c.baseCommit).toBe(run(repo, "rev-parse", "HEAD"));
    expect(new Set(c.threadIds.map((id) => thread(id).cwd)).size).toBe(3);
    for (const id of c.threadIds) {
      expect(thread(id)).toMatchObject({ title: "Try it", worktree: { baseRef: "main" } });
      expect(store.listMessages(id)[0]).toMatchObject({ role: "user", parts: [{ kind: "text", text: "go" }] });
    }
    // Kept with the project, so another daemon on the same data finds it again.
    expect(new CompareService({ store, turns, threads, bus: new EventBus() }).list()).toEqual([c]);
  });

  it("reads changes against the starting commit, committed by the agent or not", async () => {
    const c = await start("write app.ts two; commit; write new.txt x", "write app.ts three");
    const [first, second] = await compare.changes(c.id);
    expect(first).toMatchObject({
      uncommitted: 1,
      files: [
        { path: "app.ts", status: "modified", additions: 1, deletions: 1 },
        { path: "new.txt", status: "added", additions: 1 },
      ],
    });
    expect(second).toMatchObject({ uncommitted: 1, files: [{ path: "app.ts" }] });
    const committed = await compare.diff(c.id, c.threadIds[0]!, "app.ts");
    expect(committed.diff).toContain("-one\n+two");
    expect((await compare.diff(c.id, c.threadIds[0]!, "new.txt")).diff).toContain("+x");
    expect((await compare.diff(c.id, c.threadIds[1]!, "new.txt")).diff).toBe("");
  });

  it("follows renames", async () => {
    const c = await start("write other.txt x", "write app.ts one");
    const cwd = thread(c.threadIds[0]!).cwd;
    run(cwd, "mv", "app.ts", "main.ts");
    const [changes] = await compare.changes(c.id);
    expect(changes!.files).toContainEqual(expect.objectContaining({ path: "main.ts", oldPath: "app.ts", status: "renamed" }));
  });

  it("works for a project that is a subfolder of its repository", async () => {
    mkdirSync(join(repo, "web"));
    writeFileSync(join(repo, "web", "page.ts"), "one\n");
    run(repo, "add", ".");
    run(repo, "commit", "-q", "-m", "web");
    projectId = store.createProject({ name: "web", path: join(repo, "web") }).id;
    const c = await start("write web/page.ts two; write root.txt x", "write web/page.ts three; write web/new.ts x");
    const paths = (await compare.changes(c.id)).map(({ files }) => files!.map((f) => f.path));
    expect(paths).toEqual([["root.txt", "web/page.ts"], ["web/new.ts", "web/page.ts"]]);
    expect((await compare.diff(c.id, c.threadIds[1]!, "web/new.ts")).diff).toContain("+x");
    await compare.keep(c.id, c.threadIds[0]!, "Try it");
    expect(read("web/page.ts")).toBe("two\n");
    // Its worktree gone, a contender is read from its branch.
    await compare.settle(c.id, [c.threadIds[1]!], true);
    expect((await compare.changes(c.id))[1]!.files!.map((f) => f.path)).toEqual(paths[1]);
    expect((await compare.diff(c.id, c.threadIds[1]!, "web/page.ts")).diff).toContain("-one\n+three");
  });

  it("leaves nothing behind when a contender cannot be created", async () => {
    const create = threads.create.bind(threads);
    vi.spyOn(threads, "create").mockImplementation((input) => (input.model === "bad" ? Promise.reject(new Error("disk full")) : create(input)));
    await expect(start("write a.txt x", "write b.txt x", "bad")).rejects.toThrow("disk full");
    expect(compare.list()).toEqual([]);
    expect(store.listThreads()).toEqual([]);
    expect(branches()).toEqual([]);
    expect(run(repo, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("refuses a project without git, saying why", async () => {
    const plain = join(dir, "plain");
    mkdirSync(plain);
    projectId = store.createProject({ name: "plain", path: plain }).id;
    await expect(start("write a.txt x", "write b.txt x")).rejects.toThrow(/not a git repository/);
    expect(compare.list()).toEqual([]);
  });

  it("goes on when a contender fails", async () => {
    const c = await start("fail", "write a.txt x");
    expect(thread(c.threadIds[0]!).status).toBe("error");
    expect((await compare.changes(c.id)).map((x) => x.files?.length)).toEqual([0, 1]);
    await expect(compare.keep(c.id, c.threadIds[0]!, "Try it")).rejects.toThrow(/Nothing to merge/);
    await compare.keep(c.id, c.threadIds[1]!, "Try it");
    expect(read("a.txt")).toBe("x\n");
  });

  describe("keep", () => {
    it("leaves uncommitted changes alone on a different checkout", async () => {
      const c = await start("write app.ts winner", "write app.ts loser");
      const id = c.threadIds[0]!;
      const { cwd } = thread(id);
      run(cwd, "switch", "-qc", "experiment");
      await expect(compare.keep(c.id, id, "Use this")).rejects.toThrow(/experiment/);
      expect(run(cwd, "rev-parse", "HEAD")).toBe(c.baseCommit);
      expect(run(cwd, "status", "--porcelain")).toBe("M app.ts");
      expect(run(repo, "rev-parse", "HEAD")).toBe(c.baseCommit);
      expect(saved()?.keptThreadId).toBeNull();
    });

    it("reads a removed contender by its branch even when a tag has the same name", async () => {
      const c = await start("write app.ts winner", "write app.ts loser");
      const id = c.threadIds[0]!;
      const { branch } = thread(id).worktree;
      await compare.settle(c.id, [id], true);
      run(repo, "tag", branch, c.baseCommit);
      expect((await compare.changes(c.id))[0]?.files).toMatchObject([{ path: "app.ts" }]);
      expect((await compare.diff(c.id, id, "app.ts")).diff).toContain("+winner");
      await compare.keep(c.id, id, "Use this");
      expect(read("app.ts")).toBe("winner\n");
    });

    it("commits what is pending, merges, and leaves the others alone", async () => {
      const c = await start("write app.ts winner", "write app.ts loser");
      const [winner, loser] = c.threadIds as [string, string];
      await expect(compare.keep(c.id, winner, "Use the winner")).resolves.toEqual({ base: "main", commits: 1 });
      expect(read("app.ts")).toBe("winner\n");
      expect(run(repo, "log", "-1", "--format=%s", "HEAD^2")).toBe("Use the winner");
      expect(saved()).toMatchObject({ keptThreadId: winner });
      expect(thread(loser).archivedAt).toBeNull();
      expect(existsSync(thread(loser).worktree.path)).toBe(true);
      // The starting commit is saved: the changes still read the same after the merge.
      expect((await compare.changes(c.id))[0]!.files).toMatchObject([{ path: "app.ts", additions: 1, deletions: 1 }]);
    });

    it("refuses while the agent works", async () => {
      const c = await start("hang", "write a.txt x");
      await expect(compare.keep(c.id, c.threadIds[0]!, "Try it")).rejects.toThrow("Stop the agent first.");
      turns.interrupt(c.threadIds[0]!);
      await turns.waitForIdle(c.threadIds[0]!);
    });

    it("commits and merges nothing when another repository took the place of the worktree", async () => {
      const c = await start("write app.ts winner; commit", "write a.txt x");
      const { path } = thread(c.threadIds[0]!).worktree;
      run(repo, "worktree", "remove", "--force", path);
      execFileSync("git", ["clone", "-q", repo, path]);
      const heads = () => [repo, path].map((folder) => run(folder, "rev-parse", "HEAD"));
      const before = heads();
      const keep = () => compare.keep(c.id, c.threadIds[0]!, "Try it");
      await expect(keep()).rejects.toThrow(/took the place/);
      writeFileSync(join(path, "app.ts"), "theirs\n");
      await expect(keep()).rejects.toThrow(/not the worktree of this thread any more/);
      expect(heads()).toEqual(before);
      expect(run(path, "status", "--porcelain")).toBe("M app.ts");
      expect(saved()!.keptThreadId).toBeNull();
    });

    it("merges the branch of a contender whose worktree was removed", async () => {
      const c = await start("write app.ts winner", "write a.txt x");
      await compare.settle(c.id, [c.threadIds[0]!], true);
      await compare.keep(c.id, c.threadIds[0]!, "Try it");
      expect(read("app.ts")).toBe("winner\n");
    });

    it("merges the content of a file the contender took out with git rm --cached", async () => {
      const c = await start("write app.ts winner", "write a.txt x");
      run(thread(c.threadIds[0]!).cwd, "rm", "--quiet", "--cached", "app.ts");
      await compare.keep(c.id, c.threadIds[0]!, "Try it");
      expect(read("app.ts")).toBe("winner\n");
    });

    it("merges and archives a contender that took a file out with git rm --cached and left it as it was", async () => {
      const c = await start("write app.ts winner; commit", "write a.txt x");
      const id = c.threadIds[0]!;
      const untrack = () => run(thread(id).cwd, "rm", "--quiet", "--cached", "app.ts");
      untrack();
      await compare.keep(c.id, id, "Try it");
      expect(read("app.ts")).toBe("winner\n");
      untrack();
      expect(await compare.settle(c.id, [id], true)).toEqual([]);
      expect(existsSync(thread(id).worktree.path)).toBe(false);
      expect(run(repo, "show", `${thread(id).worktree.branch}:app.ts`)).toBe("winner");
    });

    it("commits nothing for an archived contender", async () => {
      const c = await start("write app.ts winner", "write a.txt x");
      const { cwd } = thread(c.threadIds[0]!);
      await compare.settle(c.id, [c.threadIds[0]!], false);
      const head = run(cwd, "rev-parse", "HEAD");
      await expect(compare.keep(c.id, c.threadIds[0]!, "Try it")).rejects.toThrow("This thread is archived");
      expect(run(cwd, "rev-parse", "HEAD")).toBe(head);
      expect(run(cwd, "status", "--porcelain")).toBe("M app.ts");
    });

    it("touches nothing when the project folder has changes of its own", async () => {
      const c = await start("write app.ts winner", "write a.txt x");
      writeFileSync(join(repo, "app.ts"), "mine\n");
      await expect(compare.keep(c.id, c.threadIds[0]!, "Try it")).rejects.toThrow(/uncommitted changes/);
      expect(read("app.ts")).toBe("mine\n");
      expect((await compare.changes(c.id))[0]!.uncommitted).toBe(1);
      expect(saved()!.keptThreadId).toBeNull();
    });

    it("reports a conflict with the base and leaves the project folder as it was", async () => {
      const c = await start("write app.ts winner", "write app.ts loser");
      writeFileSync(join(repo, "app.ts"), "moved on\n");
      run(repo, "commit", "-q", "-am", "meanwhile");
      for (const id of c.threadIds) await expect(compare.keep(c.id, id, "Try it")).rejects.toThrow(/Merge conflict in app\.ts/);
      expect(read("app.ts")).toBe("moved on\n");
      expect(run(repo, "status", "--porcelain")).toBe("");
      expect(saved()!.keptThreadId).toBeNull();
    });
  });

  describe("settle", () => {
    it("saves pending work on the branch before its worktree goes", async () => {
      const c = await start("write a.txt winner", "write b.txt loser", "hang");
      const [, loser, busy] = c.threadIds as [string, string, string];
      await expect(compare.settle(c.id, [loser, busy], true)).resolves.toEqual([]);
      for (const id of [loser, busy]) {
        expect(thread(id).archivedAt).toBeTypeOf("number");
        expect(existsSync(thread(id).worktree.path)).toBe(false);
        expect(branches()).toContain(thread(id).worktree.branch);
      }
      expect(run(repo, "show", `${thread(loser).worktree.branch}:b.txt`)).toBe("loser");
      // Still comparable, from the branch, even when a file in use kept the folder there.
      mkdirSync(join(thread(loser).worktree.path, "node_modules"), { recursive: true });
      expect((await compare.changes(c.id))[1]).toMatchObject({ uncommitted: 0, files: [{ path: "b.txt", status: "added", additions: 1 }] });
      expect((await compare.diff(c.id, loser, "b.txt")).diff).toContain("+loser");
      run(repo, "branch", "-D", thread(loser).worktree.branch);
      expect((await compare.changes(c.id))[1]!.files).toBeNull();
    });

    it("keeps the worktree when its work cannot be committed", async () => {
      const c = await start("write a.txt x", "write app.ts loser");
      const loser = c.threadIds[1]!;
      const { cwd } = thread(loser);
      run(cwd, "stash");
      writeFileSync(join(cwd, "app.ts"), "clash\n");
      run(cwd, "commit", "-q", "-am", "clash");
      expect(() => run(cwd, "stash", "pop")).toThrow();
      const left = await compare.settle(c.id, [loser], true);
      expect(left).toEqual([{ threadId: loser, reason: "Resolve the conflicts before committing." }]);
      expect(existsSync(cwd)).toBe(true);
      expect(thread(loser).archivedAt).toBeTypeOf("number");
    });

    it("leaves the worktrees unless asked", async () => {
      const c = await start("write a.txt x", "write b.txt x");
      await compare.settle(c.id, [c.threadIds[1]!], false);
      expect(existsSync(thread(c.threadIds[1]!).worktree.path)).toBe(true);
      expect((await compare.changes(c.id))[1]!.uncommitted).toBe(1);
    });
  });

  it("renames the task, but not a contender renamed on its own", async () => {
    const c = await start("write a.txt x", "write b.txt x");
    store.updateThread(c.threadIds[1]!, { title: "Mine" });
    expect(compare.rename(c.id, "Better name").title).toBe("Better name");
    expect(c.threadIds.map((id) => thread(id).title)).toEqual(["Better name", "Mine"]);
  });

  it("follows deleted threads, and ends with less than two", async () => {
    const c = await start("write a.txt x", "write b.txt x", "write c.txt x");
    const drop = (threadId: string) => {
      store.deleteThread(threadId);
      bus.publish({ type: "thread.deleted", threadId, projectId });
    };
    await compare.keep(c.id, c.threadIds[0]!, "Try it");
    drop(c.threadIds[0]!);
    expect(saved()).toMatchObject({ threadIds: c.threadIds.slice(1), keptThreadId: null });
    drop(c.threadIds[1]!);
    expect(compare.list()).toEqual([]);
    expect(events).toContainEqual({ type: "compare.deleted", comparisonId: c.id, leftThreadId: c.threadIds[2] });
    expect(store.getThread(c.threadIds[2]!)).toBeDefined();
  });

  it("goes away with its project", async () => {
    await start("write a.txt x", "write b.txt x");
    await threads.removeProject(projectId);
    expect(store.getSetting(`compare.${projectId}`)).toBeUndefined();
  });
});
