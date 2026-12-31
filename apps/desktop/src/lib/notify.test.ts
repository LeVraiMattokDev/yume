import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Message, QueuedMessage, Thread } from "@yume/protocol";
import { en } from "../i18n/en.ts";
import { attentionFor, notifyAttention } from "./notify.ts";

const app = vi.hoisted(() => ({ computerId: "a" }));
vi.mock("../state/store.ts", () => ({ getState: () => app }));

const thread = (status: Thread["status"], extra: Partial<Thread> = {}) => ({ id: "t1", title: "Fix login", status, updatedAt: 1, archivedAt: null, ...extra }) as Thread;

const known = (...threads: Thread[]) => ({ threads, queues: {}, messages: {}, turnErrors: {} });

describe("Notification navigation", () => {
  const notices: FakeNotification[] = [];
  class FakeNotification {
    static permission = "granted";
    static requestPermission = vi.fn<() => Promise<string>>();
    onclick!: () => void;
    close = vi.fn();
    constructor(readonly title: string, readonly options: NotificationOptions) { notices.push(this); }
  }
  const event = (key: string) => ({ threadId: "same", title: "Work", body: "Ready", key });
  beforeEach(() => {
    notices.length = 0;
    app.computerId = "a";
    FakeNotification.permission = "granted";
    vi.stubGlobal("Notification", FakeNotification);
    vi.stubGlobal("document", { hasFocus: () => false });
    vi.stubGlobal("window", { focus: vi.fn() });
    onTestFinished(() => { vi.unstubAllGlobals(); });
  });

  it("does not navigate to a matching thread on another computer", () => {
    const open = vi.fn();
    notifyAttention(event("done:same:1"), open);
    app.computerId = "b";
    notices[0]!.onclick();
    expect(open).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();
    expect(notices[0]!.close).toHaveBeenCalledOnce();
  });

  it("keeps identical event ids and replacement tags separate and recognizes a returning computer", () => {
    const open = vi.fn();
    const ask = event("approval:same");
    notifyAttention(ask, open);
    app.computerId = "b";
    notifyAttention(ask, open);
    expect(notices).toHaveLength(2);
    expect(notices[0]!.options.tag).not.toBe(notices[1]!.options.tag);
    app.computerId = "a";
    notifyAttention(ask, open);
    expect(notices).toHaveLength(2);
    notices[0]!.onclick();
    expect(open).toHaveBeenCalledExactlyOnceWith("same");
  });

  it("does not show an old notification after the permission prompt outlives its computer", async () => {
    FakeNotification.permission = "default";
    let allow!: () => void;
    FakeNotification.requestPermission.mockImplementationOnce(() => new Promise((resolve) => (allow = () => resolve("granted"))));
    const ask = event("said:same:1");
    notifyAttention(ask, vi.fn());
    app.computerId = "b";
    allow();
    await Promise.resolve();
    expect(notices).toHaveLength(0);
    app.computerId = "a";
    FakeNotification.permission = "granted";
    notifyAttention(ask, vi.fn());
    expect(notices).toHaveLength(1);
  });
});

describe("attentionFor", () => {
  it("fires when a running thread stops", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { updatedAt: 2 }) }, known(thread("running")), en)).toMatchObject({ body: "Done", title: "Fix login" });
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, known(thread("running")), en)?.body).toBe("Failed");
  });
  it("stays quiet otherwise", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, known(thread("idle")), en)).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("running") }, known(thread("idle")), en)).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, known(), en)).toBeNull();
  });
  it("waits for the last message of the queue", () => {
    const queued = { ...known(thread("running")), queues: { t1: [{} as QueuedMessage] } };
    expect(attentionFor({ type: "thread.updated", thread: thread("idle") }, queued, en)).toBeNull();
    // After an error the queue waits for the user.
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, queued, en)?.body).toBe("Failed");
  });
  it("lets the agent that started a sub-agent tell when all is done", () => {
    const sub = { type: "thread.updated", thread: thread("idle", { parentThreadId: "t0" }) } as const;
    expect(attentionFor(sub, known(thread("running", { id: "t0" }), thread("running")), en)).toBeNull();
    expect(attentionFor(sub, known(thread("idle", { id: "t0" }), thread("running")), en)?.body).toBe("Done");
  });
  it("leaves the answers of a Baku to its own notification", () => {
    expect(attentionFor({ type: "thread.updated", thread: thread("idle", { bakuId: "b1" }) }, known(thread("running", { bakuId: "b1" })), en)).toBeNull();
    expect(attentionFor({ type: "thread.updated", thread: thread("error", { bakuId: "b1" }) }, known(thread("running", { bakuId: "b1" })), en)?.body).toBe("Failed");
  });
  it("tells what was answered, or why there is no more", () => {
    const answered = (text: string) => {
      const parts = [{ kind: "text", text: "Let me look." }, { kind: "tool" }, { kind: "text", text }];
      return attentionFor({ type: "thread.updated", thread: thread("idle") }, { ...known(thread("running")), messages: { t1: [{ parts } as Message] } }, en)?.body;
    };
    expect(answered("**Fixed** in `login.ts`.\n\nThe tests pass.")).toBe("Fixed in login.ts. The tests pass.");
    expect(answered("Half of it is\n\n_Turn stopped: agent limit reached._")).toBe("Turn stopped: agent limit reached.");
    expect(answered("🌙".repeat(300))).toBe("🌙".repeat(200));
    expect(attentionFor({ type: "thread.updated", thread: thread("error") }, { ...known(thread("running")), turnErrors: { t1: "The connection was lost." } }, en)?.body).toBe("Failed\nThe connection was lost.");
  });
  it("fires on a pending approval", () => {
    const ask = (requestId: string, extra = {}) => ({ threadId: "t1", turnId: "u1", requestId, toolName: "Bash", title: "Run tests", createdAt: 1, ...extra });
    const a = attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [ask("r1"), ask("r2")] }, known(thread("running")), en);
    expect(a).toMatchObject({ body: "Needs approval\nRun tests", title: "Fix login", key: "approval:r2" });
    expect(attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [] }, known(thread("running")), en)).toBeNull();
    const buy = ask("r3", { toolName: "baku:click", title: "Buy · Place order", input: { kind: "buy", site: "shop.test" } });
    expect(attentionFor({ type: "thread.approvals", threadId: "t1", approvals: [buy] }, known(thread("running")), en)?.body).toBe("Buy? Place order");
  });
});
