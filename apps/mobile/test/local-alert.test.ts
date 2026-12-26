import { describe, expect, it } from "vitest";
import type { PendingApproval, Thread } from "@yume/protocol";
import { localAlert as alertFor } from "../src/lib/local-alert.ts";

const request = { requestId: "one", threadId: "thread" } as PendingApproval;
const state = { threads: [{ id: "thread", status: "running" } as Thread], approvals: [request], notify: { approvals: true, finished: true } };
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
  it("respects preferences and skips interrupted turns", () => {
    const event = { ...turn, type: "turn.completed" as const };
    expect(localAlert(event, state)?.kind).toBe("done");
    expect(localAlert({ ...event, interrupted: true }, state)).toBeUndefined();
    expect(localAlert(event, { ...state, notify: { approvals: true, finished: false } })).toBeUndefined();
    expect(localAlert({ ...turn, type: "turn.failed", error: "failed" }, state)?.kind).toBe("failed");
  });
});
