import { describe, expect, it } from "vitest";
import type { QueuedMessage, Thread } from "@yume/protocol";
import { attentionFor } from "./notify.ts";

const thread = (status: Thread["status"], extra: Partial<Thread> = {}) => ({ id: "t1", title: "Fix login", status, updatedAt: 1, archivedAt: null, ...extra }) as Thread;

const known = (...threads: Thread[]) => ({ threads, queues: {} });

describe("attentionFor", () => {
  it("fires when a running thread stops", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { updatedAt: 2 }) }, known(thread("running")))).toMatchObject({ kind: "done", title: "Fix login" });
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, known(thread("running")))?.kind).toBe("failed");
  });
  it("stays quiet otherwise", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, known(thread("idle")))).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("running") }, known(thread("idle")))).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, known())).toBeNull();
  });
  it("waits for the last message of the queue", () => {
    const queued = { ...known(thread("running")), queues: { t1: [{} as QueuedMessage] } };
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, queued)).toBeNull();
    // After an error the queue waits for the user.
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, queued)?.kind).toBe("failed");
  });
  it("lets the agent that started a sub-agent tell when all is done", () => {
    const sub = { type: "thread.updated", thread: thread("idle", { parentThreadId: "t0" }) } as const;
    expect(attentionFor(sub, known(thread("running", { id: "t0" }), thread("running")))).toBeNull();
    expect(attentionFor(sub, known(thread("idle", { id: "t0" }), thread("running")))?.kind).toBe("done");
  });
  it("leaves the answers of a Baku to its own notification", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { bakuId: "b1" }) }, known(thread("running", { bakuId: "b1" })))).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("error", { bakuId: "b1" }) }, known(thread("running", { bakuId: "b1" })))?.kind).toBe("failed");
  });
  it("fires on a pending approval", () => {
    const ask = (requestId: string) => ({ threadId: "t1", turnId: "u1", requestId, toolName: "Bash", title: "Run tests", createdAt: 1 });
    const a = attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [ask("r1"), ask("r2")] }, known(thread("running")));
    expect(a).toMatchObject({ kind: "approval", title: "Fix login", key: "approval:r2" });
    expect(attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [] }, known(thread("running")))).toBeNull();
  });
});
