import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, type BigIntStats, type PathLike } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

/** What a disk that does not keep creation dates answers. */
const undated = <T>(stat: T): T => (typeof (stat as BigIntStats | undefined)?.birthtimeNs === "bigint" ? Object.assign(stat as object, { birthtimeNs: 0n }) as T : stat);

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  return { ...real, lstatSync: (path: PathLike, options?: object) => undated(real.lstatSync(path, options)) };
});
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, lstat: async (path: PathLike, options?: object) => undated(await real.lstat(path, options)) };
});

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let daemon: TestDaemon;
let client: Awaited<ReturnType<TestDaemon["connect"]>>;
let repo: string;
let projectId: string;
beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  daemon = await startDaemon();
  client = await daemon.connect();
  repo = join(daemon.dir, "repo");
  mkdirSync(repo);
  run(repo, "init", "--quiet", "--initial-branch=main");
  run(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "-m", "init");
  projectId = (await client.call("projects.create", { name: "p", path: repo })).id;
});
afterEach(async () => {
  vi.restoreAllMocks();
  client.ws.close();
  await daemon.stop();
}, 30_000);

/** A thread whose agent has answered a message with a file. */
async function usedThread() {
  const thread = await client.call("threads.create", { projectId, providerId: "mock", model: "cloud", mode: "full-access", title: "Lanterns", workspace: "worktree" });
  const note = { name: "note.txt", mime: "text/plain", dataBase64: Buffer.from("note").toString("base64") };
  await client.call("threads.send", { threadId: thread.id, text: "Add a night mode", attachments: [note] });
  await daemon.turns.waitForIdle(thread.id);
  return { id: thread.id, attachments: join(daemon.dir, "attachments", thread.id), ...thread.worktree! };
}
const branches = () => run(repo, "branch", "--list", "--format=%(refname:short)").split("\n").sort();

it("keeps the worktree and the branch of a deleted thread, and says so", async () => {
  const { id, attachments, path, branch } = await usedThread();
  writeFileSync(join(path, "draft.txt"), "draft\n");
  expect(existsSync(attachments)).toBe(true);

  expect(await client.call("threads.delete", { threadId: id })).toEqual({ ok: true, left: [path, branch] });

  expect(daemon.store.getThread(id)).toBeUndefined();
  expect(existsSync(attachments)).toBe(false);
  expect(run(repo, "for-each-ref", `refs/yume/checkpoints/${id}/`)).toBe("");
  expect(readFileSync(join(path, "draft.txt"), "utf8")).toBe("draft\n");
  expect(branches()).toEqual(["main", branch]);
  // Still a worktree of the project: the user can finish there, or remove it with git.
  expect(run(path, "symbolic-ref", "--short", "HEAD")).toBe(branch);
});

it("keeps nothing of a thread whose worktree git removed when it was archived", async () => {
  const { id, path } = await usedThread();
  run(path, "config", "user.name", "Test");
  run(path, "config", "user.email", "test@example.com");
  await client.call("threads.settle", { threadId: id, removeWorktree: true });
  expect(existsSync(path)).toBe(false);
  expect(await client.call("threads.delete", { threadId: id })).toEqual({ ok: true });
  expect(branches()).toEqual(["main"]);
});
