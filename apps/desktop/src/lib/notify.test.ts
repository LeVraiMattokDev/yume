import { describe, expect, it } from "vitest";
import type { Thread } from "@yume/protocol";
import { attentionFor } from "./notify.ts";

const thread = (status: Thread["status"], extra: Partial<Thread> = {}) => ({ id: "t1", title: "Fix login", status, updatedAt: 1, archivedAt: null, ...extra }) as Thread;

describe("attentionFor", () => {
  it("fires when a running thread stops", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { updatedAt: 2 }) }, [thread("running")])).toMatchObject({ kind: "done", title: "Fix login" });
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, [thread("running")])?.kind).toBe("failed");
  });
  it("stays quiet otherwise", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, [thread("idle")])).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("running") }, [thread("idle")])).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, [])).toBeNull();
  });
  it("leaves the answers of a Baku to its own notification", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { bakuId: "b1" }) }, [thread("running", { bakuId: "b1" })])).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("error", { bakuId: "b1" }) }, [thread("running", { bakuId: "b1" })])?.kind).toBe("failed");
  });
  it("fires on a pending approval", () => {
    const ask = (requestId: string) => ({ threadId: "t1", turnId: "u1", requestId, toolName: "Bash", title: "Run tests", createdAt: 1 });
    const a = attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [ask("r1"), ask("r2")] }, [thread("running")]);
    expect(a).toMatchObject({ kind: "approval", title: "Fix login", key: "approval:r2" });
    expect(attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [] }, [thread("running")])).toBeNull();
  });
});
