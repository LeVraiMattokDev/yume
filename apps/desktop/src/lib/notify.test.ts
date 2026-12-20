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
  it("fires on a pending approval", () => {
    const part = { kind: "approval", requestId: "r1", toolName: "Bash", title: "Run tests", status: "pending" } as const;
    const a = attentionFor({ type: "message.part", threadId: "t1", messageId: "m", partIndex: 0, part }, [thread("running")]);
    expect(a).toMatchObject({ kind: "approval", title: "Fix login", key: "approval:r1" });
    expect(attentionFor({ type: "message.part", threadId: "t1", messageId: "m", partIndex: 0, part: { ...part, status: "allowed" } }, [])).toBeNull();
  });
});
