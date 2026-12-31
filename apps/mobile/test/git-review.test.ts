import { describe, expect, it, vi } from "vitest";
import type { GitStatus, RpcResult } from "@yume/protocol";
import type { call } from "../src/state/store.ts";
import { afterCommit, GitReview, reviewTarget, type GitAction } from "../src/lib/git-review.ts";

const threadId = "shared";
const revision = "a".repeat(64);
const head = "b".repeat(40);
const baseHead = "c".repeat(40);
const file = { path: "note.txt", status: "modified", staged: false, additions: 2, deletions: 1 } as const;
const preview = { path: file.path, diff: "+first", binary: false, truncated: false };
const commit = { name: "commit", message: "  Keep this  " } as const;
const discard = { name: "discard", file, preview } as const;
const merge = { name: "merge" } as const;
const pr = { name: "pr" } as const;
const changed = "Review again";

function open({ worktree = false, legacy = false } = {}) {
  const status: GitStatus = {
    at: 1, isRepo: true, branch: "topic", upstream: null, ahead: 1, behind: 0,
    files: worktree ? [] : [file], revision: legacy ? undefined : revision,
  };
  const branch: RpcResult<"git.branch"> = { branch: "topic", base: "main", ahead: 1, files: [file], ...(!legacy && { head, baseHead }) };
  const answers: Record<string, unknown> = {
    "git.status": status, "git.branch": branch, "git.diff": preview, "git.commit": { commit: head, files: 1 },
    "git.discard": { ok: true }, "git.merge": { commits: 1, base: "main" },
    "git.pullRequest": { url: "https://example.test/1", created: false },
  };
  const rpc = vi.fn(async (method: string, _params: unknown, _timeout?: number) => answers[method]);
  const owner = { computer: "a", connection: {}, threadId, focused: true };
  const connection = owner.connection;
  const session = new GitReview(threadId, worktree ? branch.branch : undefined, rpc as typeof call,
    () => owner.focused && owner.computer === "a" && owner.threadId === threadId && owner.connection === connection);
  return { session, rpc, owner, answers, status, branch };
}

describe("Changes on the phone", () => {
  it.each<[GitAction, string, object]>([
    [commit, "git.commit", { message: "Keep this", expectedRevision: revision }],
    [discard, "git.discard", { path: file.path, expectedRevision: revision }],
    [merge, "git.merge", { expected: { head, baseHead } }],
    [pr, "git.pullRequest", { expectedHead: head }],
  ])("binds $name to the reviewed revision", async (action, method, params) => {
    const { session, rpc } = open({ worktree: action === merge || action === pr });
    const seen = await session.read();
    rpc.mockClear();
    expect(await session.run(seen!, action, changed)).toMatchObject({ name: action.name });
    expect(rpc.mock.calls.map(([name, sent]) => [name, sent])).toEqual([[method, { threadId, ...params }]]);
  });

  it.each(["computer", "connection", "thread", "focus"])("ignores an old confirmation after changing %s", async (change) => {
    const { session, rpc, owner } = open();
    const review = await session.read();
    if (change === "computer") owner.computer = "b";
    if (change === "connection") owner.connection = {};
    if (change === "thread") owner.threadId = "other";
    if (change === "focus") owner.focused = false;
    rpc.mockClear();
    expect(await session.run(review!, discard, changed)).toBeUndefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("distinguishes moves, restored worktrees and archival from the same imported thread", () => {
    const worktree = { path: "/work", branch: "topic", baseRef: "main", mark: "old" };
    const thread = { id: threadId, cwd: "/work", projectId: "p", worktree, archivedAt: null };
    const before = reviewTarget(thread);
    for (const patch of [{ cwd: "/new" }, { archivedAt: 1 }, { worktree: { ...worktree, mark: "new" } }, { worktree: null }]) {
      expect(reviewTarget({ ...thread, ...patch })).not.toBe(before);
    }
  });

  it("ignores a slow read or failure after another refresh and invalidates the previous native alert", async () => {
    const { session, rpc, answers, status } = open();
    const seen = await session.read();
    const slow = Promise.withResolvers<GitStatus>();
    answers["git.status"] = slow.promise;
    const first = session.read();
    const failed = Promise.withResolvers<GitStatus>();
    answers["git.status"] = failed.promise;
    const second = session.read();
    answers["git.status"] = { ...status, revision: "d".repeat(64) };
    const latest = await session.read();
    slow.resolve(status);
    failed.reject(new Error("late"));
    expect(await Promise.all([first, second])).toEqual([undefined, undefined]);
    rpc.mockClear();
    await expect(session.run(seen!, discard, changed)).rejects.toThrow(changed);
    expect(rpc).not.toHaveBeenCalled();
    session.invalidate();
    await expect(session.run(latest!, discard, changed)).rejects.toThrow(changed);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("never shows a late pull request and serializes repeated taps", async () => {
    const { session, rpc, answers, owner } = open({ worktree: true });
    const seen = await session.read();
    const waiting = Promise.withResolvers<RpcResult<"git.pullRequest">>();
    answers["git.pullRequest"] = waiting.promise;
    rpc.mockClear();
    const result = session.run(seen!, pr, changed);
    const again = session.run(seen!, pr, changed);
    owner.connection = {};
    waiting.resolve({ url: "https://example.test/late", created: true });
    expect(await Promise.all([result, again])).toEqual([undefined, undefined]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("accepts the result of a write that emitted git.changed before replying", async () => {
    const { session, answers } = open();
    const review = await session.read();
    const reply = Promise.withResolvers<RpcResult<"git.commit">>();
    answers["git.commit"] = reply.promise;
    const result = session.run(review!, commit, changed);
    session.invalidate();
    reply.resolve({ files: 1, commit: head });
    expect(await result).toEqual({ name: "commit", files: 1, commit: head });
  });

  it("drops a late preview when a new status has the same path and timestamp", async () => {
    const { session, answers } = open();
    const review = await session.read();
    const waiting = Promise.withResolvers<RpcResult<"git.diff">>();
    answers["git.diff"] = waiting.promise;
    const earlier = session.preview(review!, file, false);
    const next = await session.read();
    answers["git.diff"] = preview;
    expect(await session.preview(next!, file, false)).toEqual(preview);
    waiting.resolve({ ...preview, diff: "+obsolete" });
    expect(await earlier).toBeUndefined();
  });

  it("keeps local changes readable when the worktree branch could not be checked", async () => {
    const { session, rpc, answers, status } = open({ worktree: true });
    answers["git.status"] = { ...status, files: [file] };
    answers["git.branch"] = Promise.reject(new Error("Missing branch"));
    const review = await session.read();
    expect(review).toMatchObject({ status: { files: [file] }, branch: null, branchError: "Missing branch" });
    rpc.mockClear();
    await expect(session.run(review!, pr, changed)).rejects.toThrow(changed);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a review for another checked out branch", async () => {
    const { session, rpc, answers, status } = open({ worktree: true });
    answers["git.status"] = { ...status, branch: "other" };
    const review = await session.read();
    rpc.mockClear();
    await expect(session.run(review!, merge, changed)).rejects.toThrow(changed);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("retains edits while a commit is running, even if the user retyped the same message", () => {
    const sent = { text: "First" };
    expect(afterCommit(sent, sent)).toEqual({ text: "" });
    for (const current of [{ text: "Second" }, { ...sent }]) expect(afterCommit(current, sent)).toBe(current);
  });

  it("shows a revision refusal without retrying the write or clearing the draft", async () => {
    const { session, rpc } = open();
    const seen = await session.read();
    const sent = { text: "First" };
    let message = sent;
    rpc.mockClear().mockRejectedValueOnce(new Error("Moved"));
    await expect(session.run(seen!, commit, changed).then((result) => {
      if (result?.name === "commit") message = afterCommit(message, sent);
    })).rejects.toThrow("Moved");
    expect(message).toBe(sent);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(session.busy).toBe(false);
  });
});

describe("Older Git daemons", () => {
  it("discards a file only after checking the same metadata and preview", async () => {
    const { session, rpc } = open({ legacy: true });
    const review = await session.read();
    rpc.mockClear();
    await session.run(review!, discard, changed);
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(["git.status", "git.diff", "git.discard"]);
    expect(rpc.mock.calls.at(-1)?.[1]).toEqual({ threadId, path: file.path });
  });

  it("detects edits with the same line counts before throwing a file away", async () => {
    const { session, rpc, answers } = open({ legacy: true });
    const review = await session.read();
    answers["git.diff"] = { ...preview, diff: "+later" };
    rpc.mockClear();
    await expect(session.run(review!, discard, changed)).rejects.toThrow(changed);
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(["git.status", "git.diff"]);
  });

  it("sends a known head for a pull request but never a partial pair for a merge", async () => {
    const { session, rpc, answers, branch } = open({ worktree: true });
    answers["git.branch"] = { ...branch, baseHead: undefined };
    const first = await session.read();
    await session.run(first!, pr, changed);
    expect(rpc.mock.calls.at(-1)?.[1]).toEqual({ threadId, expectedHead: head });
    const next = await session.read();
    await session.run(next!, merge, changed);
    expect(rpc.mock.calls.at(-1)?.[1]).toEqual({ threadId });
  });

  it("checks again before writing and ignores only the read timestamp", async () => {
    const { session, rpc, answers, status } = open({ legacy: true });
    const seen = await session.read();
    answers["git.status"] = { ...status, at: 2 };
    rpc.mockClear();
    await session.run(seen!, commit, changed);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["git.status", "git.commit"]);
    expect(rpc.mock.calls.at(-1)?.[1]).toEqual({ threadId, message: "Keep this" });
  });

  it.each([commit, discard, merge, pr])("rejects a stale $name even when the file count has not changed", async (action) => {
    const worktree = action.name === "merge" || action.name === "pr";
    const { session, rpc, answers, status, branch } = open({ worktree, legacy: true });
    const seen = await session.read();
    const files = [{ ...file, staged: true }];
    if (worktree) answers["git.branch"] = { ...branch, files };
    else answers["git.status"] = { ...status, files };
    rpc.mockClear();
    await expect(session.run(seen!, action, changed)).rejects.toThrow(changed);
    expect(rpc.mock.calls.every(([method]) => method === "git.status" || method === "git.branch")).toBe(true);
  });

  it("stops if a reconnect arrives during the final read", async () => {
    const { session, rpc, answers, status, owner } = open({ legacy: true });
    const seen = await session.read();
    const slow = Promise.withResolvers<GitStatus>();
    answers["git.status"] = slow.promise;
    rpc.mockClear();
    const result = session.run(seen!, discard, changed);
    owner.connection = {};
    slow.resolve(status);
    expect(await result).toBeUndefined();
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(["git.status"]);
  });

  it("rejects a confirmation if git.changed arrives during the final read", async () => {
    const { session, rpc, answers, status } = open({ legacy: true });
    const review = await session.read();
    const waiting = Promise.withResolvers<GitStatus>();
    answers["git.status"] = waiting.promise;
    rpc.mockClear();
    const result = session.run(review!, commit, changed);
    session.invalidate();
    waiting.resolve(status);
    await expect(result).rejects.toThrow(changed);
    expect(rpc.mock.calls.map(([method]) => method)).toEqual(["git.status"]);
  });
});
