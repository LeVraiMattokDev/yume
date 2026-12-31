import { describe, expect, it } from "vitest";
import type { PendingApproval, QueuedMessage, Thread } from "@yume/protocol";
import { localAlert as alertFor } from "../src/lib/local-alert.ts";

const request = { requestId: "one", threadId: "thread" } as PendingApproval;
const state = { threads: [{ id: "thread", status: "running" } as Thread], approvals: [request], notify: { approvals: true, finished: true }, queues: {} };
const localAlert = (event: Parameters<typeof alertFor>[0], snapshot: typeof state) => alertFor(event, snapshot, new Set());
const turn = { threadId: "thread", turnId: "turn", at: 1 };

describe("local notifications", () => {
  it("reports other threads and skips the status following a subscribed turn", () => {
    const scoped = new Set<string>();
    const update = { type: "thread.updated" as const, thread: { id: "thread", status: "idle" } as Thread };
    expect(alertFor(update, state, scoped)?.kind).toBe("done");
    alertFor({ ...turn, type: "turn.completed" }, state, scoped);
    expect(alertFor(update, state, scoped)).toBeUndefined();
  });
  it("only alerts on new approvals", () => {
    const event = { type: "thread.approvals" as const, threadId: "thread", approvals: [request] };
    expect(localAlert(event, state)).toBeUndefined();
    expect(localAlert(event, { ...state, approvals: [] })?.kind).toBe("approval");
    expect(localAlert({ ...event, approvals: [] }, state)).toBeUndefined();
  });
  it("does not announce success between queued turns, but still reports failures", () => {
    const queued = { ...state, queues: { thread: [{ id: "next" } as QueuedMessage] } };
    expect(localAlert({ ...turn, type: "turn.completed" }, queued)).toBeUndefined();
    expect(localAlert({ type: "thread.updated", thread: { ...state.threads[0]!, status: "idle" } }, queued)).toBeUndefined();
    expect(localAlert({ ...turn, type: "turn.failed", error: "failed" }, queued)?.kind).toBe("failed");
  });
  it("keeps Bakus quiet and only announces requests from sub-agents", () => {
    const approval = { type: "thread.approvals" as const, threadId: "thread", approvals: [request] };
    for (const kind of [{ bakuId: "b" }, { parentThreadId: "p" }]) {
      const thread = { ...state.threads[0]!, ...kind };
      const snapshot = { ...state, threads: [thread], approvals: [] };
      expect(localAlert(approval, snapshot)?.kind).toBe(thread.bakuId ? undefined : "approval");
      expect(localAlert({ ...turn, type: "turn.completed" }, snapshot)).toBeUndefined();
      expect(localAlert({ ...turn, type: "turn.failed", error: "failed" }, snapshot)).toBeUndefined();
      expect(localAlert({ type: "thread.updated", thread: { ...thread, status: "idle" } }, snapshot)).toBeUndefined();
      expect(localAlert({ type: "thread.updated", thread: { ...thread, status: "error" } }, snapshot)).toBeUndefined();
    }
  });
  it("respects preferences and skips interrupted turns", () => {
    const event = { ...turn, type: "turn.completed" as const };
    expect(localAlert(event, state)?.kind).toBe("done");
    expect(localAlert({ ...event, interrupted: true }, state)).toBeUndefined();
    expect(localAlert(event, { ...state, notify: { approvals: true, finished: false } })).toBeUndefined();
    expect(localAlert({ ...turn, type: "turn.failed", error: "failed" }, state)?.kind).toBe("failed");
  });
});
