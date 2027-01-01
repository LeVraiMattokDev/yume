import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonEvent, DaemonInfo, PendingApproval, ProviderInfo, RpcMethod, RpcParams, SendResult, Settings, Thread } from "@yume/protocol";
import type { ConnectionStatus } from "../src/lib/client.ts";

/** What the phone keeps. */
const kept = vi.hoisted(() => new Map<string, string>());
const draftWrites = vi.hoisted(() => vi.fn<(value: string) => Promise<void> | undefined>());
const phone = vi.hoisted(() => ({ currentState: "active", addEventListener: vi.fn() }));
vi.mock("react-native", () => ({ AppState: phone, Platform: { OS: "ios" } }));
vi.mock("expo-crypto", () => {
  let serial = 0;
  return { getRandomBytes: (n: number) => new Uint8Array(n).fill(++serial) };
});
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      const delay = key === "yume.drafts" && draftWrites(value);
      if (delay) await delay;
      kept.set(key, value);
    },
    removeItem: async (key: string) => kept.delete(key),
  },
}));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => kept.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => kept.set(key, value),
  deleteItemAsync: async (key: string) => kept.delete(key),
}));

/** What the computer answers, by method. A promise is an answer that takes its time. */
let answers: Partial<Record<RpcMethod, unknown>>;
let calls: { method: RpcMethod; params: object }[];
let computer: FakeClient;
let sendReceipts = false;

class FakeClient {
  onStatus: (status: ConnectionStatus) => void = () => {};
  onEvent: (event: DaemonEvent) => void = () => {};
  constructor() {
    computer = this;
  }
  connect() {
    this.onStatus({ state: "open", daemon: { sendReceipts } as DaemonInfo, url: "https://pc.tail1.ts.net" });
  }
  async call(method: RpcMethod, params: object) {
    calls.push({ method, params });
    const answer = answers[method] ?? [];
    return typeof answer === "function" ? answer(params) : answer;
  }
  setUrls() {}
  close() {}
  pause() {}
  holdOpen() { return () => {}; }
  resume() {}
}
vi.mock("../src/lib/client.ts", async (original) => ({ ...(await original<typeof import("../src/lib/client.ts")>()), DaemonClient: FakeClient, giveKeyBack: vi.fn() }));
const { DaemonError } = await import("../src/lib/client.ts");

const {
  addComputer, answer, archiveThread, boot, followNotification, forgetComputer, getState, NEW_DRAFT, openThread, readOutcome, readThread, retryThread, retryThreads,
  sendDraft, set, setDraft, setGroupByProject, startThread, switchComputer, toggleFold, togglePin,
} = await import("../src/state/store.ts");

const agent = (id: string, state: ProviderInfo["availability"]["state"] = "ready") => ({ id, enabled: true, availability: { state }, defaultModel: `${id}-1`, models: [] }) as unknown as ProviderInfo;
const thread = (id: string) => ({ id, title: id, projectId: "p", archivedAt: null, updatedAt: 0 }) as Thread;
const request = (requestId: string) => ({ threadId: "t", requestId, createdAt: 0 }) as PendingApproval;
const settled = () => new Promise((resolve) => setTimeout(resolve));
const savedTexts = (id = getState().computerId!) => JSON.parse(kept.get("yume.drafts") ?? "{}").computers?.[id] ?? {};

let pairings = 0;
const pair = async () => {
  pairings++;
  await addComputer({ computer: { id: `c${pairings}`, name: "pc", deviceId: "dev_1", addresses: [{ kind: null, url: "https://pc.tail1.ts.net" }] }, token: "key" });
  await settled();
};

beforeEach(() => {
  draftWrites.mockReset();
  sendReceipts = false;
  calls = [];
  set({ drafts: {} });
  answers = { "bakus.list": { bakus: [] }, "settings.get": { defaultProviderId: null, defaultMode: "approval-required", defaultEffort: null } as Settings, "providers.list": [agent("claude-code")] };
});

describe("saved phone data", () => {
  it("uses recent activity by default and remembers project grouping only on this phone", async () => {
    kept.delete("yume.groupByProject");
    await boot();
    expect(getState().groupByProject).toBe(false);
    setGroupByProject(true);
    expect(kept.get("yume.groupByProject")).toBe("true");
    await pair();
    expect(getState().groupByProject).toBe(true);
    expect(calls.some(({ method }) => method === "settings.update")).toBe(false);
    set({ groupByProject: false });
    await boot();
    expect(getState().groupByProject).toBe(true);
    setGroupByProject(false);
    expect(kept.get("yume.groupByProject")).toBe("false");
  });

  it("can start with unreadable preferences and a null draft list", async () => {
    kept.set("yume.computers", JSON.stringify({}));
    kept.set("yume.groupByProject", JSON.stringify("true"));
    kept.set("yume.theme", JSON.stringify("old-sky"));
    kept.set("yume.notify", "null");
    kept.set("yume.drafts", "null");
    await boot();
    expect(getState()).toMatchObject({ ready: true, computers: [], theme: "auto", groupByProject: false, notify: { approvals: true, finished: true }, drafts: {} });
  });

  it("restores usable addresses and drafts beside invalid entries", async () => {
    const url = "https://pc.tail1.ts.net";
    kept.set("yume.computers", JSON.stringify([
      null, { id: "incomplete" },
      { id: "valid", name: "Desktop", deviceId: "dev_1", addresses: [null, {}, { url: "not an address" }, { kind: null, url }] },
    ]));
    kept.set("yume.computer", JSON.stringify("valid"));
    kept.set("yume.key.valid", "key");
    kept.set("yume.theme", JSON.stringify("mist"));
    kept.set("yume.notify", JSON.stringify({ finished: false }));
    kept.set("yume.drafts", JSON.stringify({ bad: {}, empty: null, good: "Keep it" }));
    await boot();
    await settled();
    expect(getState()).toMatchObject({ computerId: "valid", theme: "mist", notify: { approvals: true, finished: false } });
    expect(getState().computers).toMatchObject([{ id: "valid", addresses: [{ kind: null, url }] }]);
    expect(getState().drafts).toEqual({ good: { text: "Keep it", pictures: [] } });
  });
});

describe("opening a notification", () => {
  it("never opens a matching thread on this computer when the notification has no known owner", async () => {
    answers["threads.list"] = [thread("same")];
    await pair();
    const forgotten = getState().computerId!;
    await pair();
    await forgetComputer(forgotten);
    const selected = getState().computerId;
    const list = vi.fn();
    const show = vi.fn();
    for (const id of [forgotten, undefined, "", 42]) followNotification(id, "same", list, show);
    await settled();
    expect(list).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    expect(getState().computerId).toBe(selected);
    followNotification(selected, "same", list, show);
    expect(show.mock.calls).toEqual([["same"]]);
  });

  it("waits for the selected computer and its own list, then cancels on another switch", async () => {
    answers["threads.list"] = [thread("same")];
    await pair();
    const first = getState().computerId!;
    await pair();
    const second = getState().computerId!;
    const pending = Promise.withResolvers<Thread[]>();
    answers["threads.list"] = pending.promise;
    const list = vi.fn();
    const show = vi.fn();
    followNotification(first, "same", list, show);
    await settled();
    expect(list).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    await switchComputer(second);
    pending.resolve([thread("same")]);
    await settled();
    expect(show).not.toHaveBeenCalled();
    followNotification(first, "same", list, show);
    await settled();
    expect(getState().computerId).toBe(first);
    expect(show.mock.calls).toEqual([["same"]]);
  });

  it("does not navigate on a missing key or a missing thread", async () => {
    await pair();
    const owner = getState().computerId!;
    kept.delete(`yume.key.${owner}`);
    await pair();
    const selected = getState().computerId!;
    const show = vi.fn();
    followNotification(selected, "missing", vi.fn(), show);
    followNotification(owner, "same", vi.fn(), show);
    await settled();
    expect(getState().connection.state).toBe("refused");
    expect(show).not.toHaveBeenCalled();
  });

  it("only opens the last tap when two notifications arrive during startup", async () => {
    const pending = Promise.withResolvers<Thread[]>();
    answers["threads.list"] = pending.promise;
    await pair();
    const show = vi.fn();
    const stop = followNotification(getState().computerId, "first", vi.fn(), show);
    stop?.();
    followNotification(getState().computerId, "second", vi.fn(), show);
    pending.resolve([thread("first"), thread("second")]);
    await settled();
    expect(show.mock.calls).toEqual([["second"]]);
  });
});

describe("approvals during a reconnect", () => {
  it("merges live requests and clears with a delayed list from other threads", async () => {
    answers["approvals.list"] = [request("no-longer-waiting")];
    await pair();
    const pending = Promise.withResolvers<PendingApproval[]>();
    answers["approvals.list"] = pending.promise;
    computer.connect();
    const latest = { ...request("latest"), threadId: "a", createdAt: 2 };
    const waiting = { ...request("waiting"), threadId: "b", createdAt: 1 };
    computer.onEvent({ type: "thread.approvals", threadId: "a", approvals: [latest] });
    computer.onEvent({ type: "thread.approvals", threadId: "c", approvals: [] });
    computer.onEvent({ type: "thread.deleted", threadId: "d", projectId: "p" });
    pending.resolve([waiting, { ...request("stale"), threadId: "a" }, { ...request("expired"), threadId: "c" }, { ...request("deleted"), threadId: "d" }]);
    await settled();
    expect(getState().approvals).toEqual([waiting, latest]);
  });

  it("preserves a local answer while loading other requests for the same thread", async () => {
    answers["approvals.list"] = [request("first")];
    await pair();
    const pending = Promise.withResolvers<PendingApproval[]>();
    answers["approvals.list"] = pending.promise;
    computer.connect();
    await answer(request("first"), "deny");
    pending.resolve([request("first"), request("second")]);
    await settled();
    expect(getState().approvals).toEqual([request("second")]);
  });
});

describe("pins and new replies on this phone", () => {
  const marks = () => ({ pinnedThreads: getState().pinnedThreads, unread: getState().unread });
  const saved = () => `yume.threadMarks.${getState().computerId}`;
  const update = (id: string, status: Thread["status"], more: Partial<Thread> = {}) =>
    computer.onEvent({ type: "thread.updated", thread: { ...thread(id), status, ...more } });

  it("keeps pin order and replies separate even when two computers use the same ids", async () => {
    answers["threads.list"] = [thread("a"), thread("b")];
    await pair();
    const first = getState().computerId!;
    const firstKey = saved();
    const old = computer;
    calls = [];
    togglePin("b");
    togglePin("a");
    update("b", "running");
    update("b", "idle");
    const original = { pinnedThreads: ["a", "b"], unread: ["b"] };
    expect(marks()).toEqual(original);
    expect(JSON.parse(kept.get(firstKey)!)).toEqual(original);
    expect(calls).toEqual([]);
    await pair();
    const second = getState().computerId!;
    const secondKey = saved();
    old.onEvent({ type: "thread.deleted", threadId: "b", projectId: "p" });
    expect(marks()).toEqual({ pinnedThreads: [], unread: [] });
    togglePin("b");
    await Promise.all([switchComputer(first), switchComputer(second), switchComputer(first)]);
    await settled();
    expect(marks()).toEqual(original);
    togglePin("a");
    const close = readThread("b");
    close();
    await boot();
    await settled();
    expect(marks()).toEqual({ pinnedThreads: ["b"], unread: [] });
    await forgetComputer(second);
    expect(kept.has(secondKey)).toBe(false);
    expect(kept.has(firstKey)).toBe(true);
    await forgetComputer(first);
    expect(kept.has(firstKey)).toBe(false);
  });

  it("remembers the folded threads of each computer until it is forgotten", async () => {
    answers["threads.list"] = [thread("a"), { ...thread("child"), parentThreadId: "a" }, thread("b")];
    await pair();
    const first = getState().computerId!;
    const key = `yume.foldedThreads.${first}`;
    toggleFold("a");
    toggleFold("b");
    toggleFold("b");
    expect(getState().foldedThreads).toEqual(["a"]);
    await pair();
    expect(getState().foldedThreads).toEqual([]);
    await switchComputer(first);
    await settled();
    expect(getState().foldedThreads).toEqual(["a"]);
    await boot();
    await settled();
    expect(getState().foldedThreads).toEqual(["a"]);
    await forgetComputer(first);
    expect(kept.has(key)).toBe(false);
  });

  it("keeps the saved folds while the list of threads is missing or partial", async () => {
    answers["threads.list"] = [thread("a"), thread("b"), thread("c")];
    await pair();
    const first = getState().computerId!;
    const saved = () => JSON.parse(kept.get(`yume.foldedThreads.${first}`)!);
    toggleFold("a");
    toggleFold("b");
    await pair();

    // The first computer answers with an error, then with a part of its list.
    answers["threads.list"] = () => Promise.reject(new DaemonError("internal", "busy"));
    const change = switchComputer(first);
    toggleFold("c");
    expect(saved()).toEqual(["b", "a"]);
    await change;
    await settled();
    expect(getState().foldedThreads).toEqual(["b", "a"]);
    expect(getState().threads).toEqual([]);
    toggleFold("c");
    expect(getState().foldedThreads).toEqual(["c", "b", "a"]);
    expect(saved()).toEqual(["c", "b", "a"]);
    answers["threads.list"] = [thread("c")];
    await retryThreads();
    await settled();
    expect(getState().threads).toHaveLength(1);
    toggleFold("c");
    expect(getState().foldedThreads).toEqual(["b", "a"]);
    expect(saved()).toEqual(["b", "a"]);
  });

  it("forgets the fold of a deleted thread", async () => {
    answers["threads.list"] = [thread("a"), thread("b")];
    await pair();
    toggleFold("a");
    toggleFold("b");
    computer.onEvent({ type: "thread.deleted", threadId: "a", projectId: "p" });
    expect(getState().foldedThreads).toEqual(["b"]);
    expect(JSON.parse(kept.get(`yume.foldedThreads.${getState().computerId}`)!)).toEqual(["b"]);
  });

  it("only marks observed turns that finish away from the conversation", async () => {
    answers["threads.list"] = [{ ...thread("old"), status: "idle" }, { ...thread("failed"), status: "error" }];
    await pair();
    expect(getState().unread).toEqual([]);
    const closeTerminal = openThread("a");
    const previous = readThread("x");
    const close = readThread("visible");
    previous();
    for (const id of ["a", "failed", "visible", "child", "bot", "gone", "compact"]) update(id, "running");
    update("a", "idle");
    update("a", "idle");
    update("failed", "error");
    update("visible", "idle");
    update("old", "idle", { title: "Renamed" });
    update("first", "idle");
    update("child", "idle", { parentThreadId: "a" });
    update("bot", "idle", { bakuId: "b" });
    update("gone", "idle", { archivedAt: 1 });
    update("compact", "compacting");
    expect(getState().unread).toEqual(["a", "failed"]);
    closeTerminal();
    close();
    update("visible", "running");
    update("visible", "idle");
    readThread("a")();
    expect(JSON.parse(kept.get(saved())!)).toEqual({ pinnedThreads: [], unread: ["failed", "visible"] });
  });

  it("retains marks through a failed reconnect and notices work that ended offline", async () => {
    answers["threads.list"] = [{ ...thread("reply"), status: "running" }, thread("keep"), thread("gone")];
    await pair();
    togglePin("keep");
    togglePin("gone");
    answers["threads.list"] = async () => { throw new Error("Offline"); };
    computer.connect();
    await settled();
    expect(marks()).toEqual({ pinnedThreads: ["gone", "keep"], unread: [] });
    answers["threads.list"] = [{ ...thread("reply"), status: "idle" }, thread("keep")];
    retryThreads();
    await settled();
    expect(marks()).toEqual({ pinnedThreads: ["keep"], unread: ["reply"] });
    readThread("reply")();
    computer.connect();
    await settled();
    expect(getState().unread).toEqual([]);
  });

  it("waits for fresh messages after reconnect before treating the visible reply as read", async () => {
    answers["threads.list"] = [{ ...thread("a"), status: "running" }];
    await pair();
    const unsubscribe = openThread("a");
    await settled();
    const close = readThread("a");
    answers["threads.list"] = [{ ...thread("a"), status: "idle" }];
    answers["threads.messages"] = async () => { throw new Error("Offline"); };
    computer.connect();
    await settled();
    expect(getState().loadErrors.a).toBe("Offline");
    expect(getState().unread).toEqual(["a"]);
    answers["threads.messages"] = [{ id: "fresh" }];
    retryThread("a");
    await settled();
    expect(getState().unread).toEqual([]);
    close();
    unsubscribe();
  });

  it("keeps a reply received while a pending request holds the connection in the background", async () => {
    await pair();
    await boot();
    await settled();
    const close = readThread("a");
    update("a", "running");
    try {
      phone.currentState = "background";
      update("a", "idle");
      expect(getState().unread).toEqual(["a"]);
    } finally {
      phone.currentState = "active";
      phone.addEventListener.mock.calls.at(-1)![1]("active");
      close();
    }
    expect(getState().unread).toEqual([]);
  });

  it("validates saved ids and waits for a successful list before dropping missing ones", async () => {
    await pair();
    kept.set(saved(), JSON.stringify({ pinnedThreads: ["p", "p", null, 2, "", "gone", "baku"], unread: ["p", "gone", "child"] }));
    answers["threads.list"] = async () => { throw new Error("Offline"); };
    await switchComputer(getState().computerId!);
    await settled();
    update("new", "running");
    expect(marks()).toEqual({ pinnedThreads: ["p", "gone", "baku"], unread: ["p", "gone", "child"] });
    answers["threads.list"] = [thread("p"), { ...thread("child"), parentThreadId: "p" }, { ...thread("baku"), bakuId: "b" }];
    retryThreads();
    await settled();
    expect(marks()).toEqual({ pinnedThreads: ["p"], unread: ["p"] });
    kept.set(saved(), JSON.stringify({ pinnedThreads: {}, unread: 1 }));
    await switchComputer(getState().computerId!);
    expect(marks()).toEqual({ pinnedThreads: [], unread: [] });
  });

  it("cleans up archives, project deletions and individual deletions without changing other pins", async () => {
    await pair();
    for (const id of ["archived", "deleted", "project", "keep"]) {
      update(id, "running");
      update(id, "idle", { projectId: id === "keep" ? "q" : "p" });
      togglePin(id);
    }
    update("archived", "idle", { archivedAt: 1 });
    update("baku", "idle", { bakuId: "b" });
    for (const id of ["archived", "baku", "unknown"]) togglePin(id);
    expect(marks()).toEqual({ pinnedThreads: ["keep", "project", "deleted"], unread: ["deleted", "project", "keep"] });
    computer.onEvent({ type: "thread.deleted", threadId: "deleted", projectId: "p" });
    expect(marks()).toEqual({ pinnedThreads: ["keep", "project"], unread: ["project", "keep"] });
    computer.onEvent({ type: "project.deleted", projectId: "p" });
    expect(JSON.parse(kept.get(saved())!)).toEqual({ pinnedThreads: ["keep"], unread: ["keep"] });
  });
});

describe("the lists of a computer", () => {
  it.each(["approvals.list", "projects.list", "settings.get"] as const)("still picks an available agent when %s fails", async (method) => {
    answers[method] = async () => { throw new Error("Not supported"); };
    answers["threads.list"] = [thread("latest")];
    await pair();
    expect(getState().loaded).toBe(true);
    expect(getState().next.providerId).toBe("claude-code");
    expect(getState().providers).toHaveLength(1);
  });

  it("shows agents and projects without waiting for pending approvals", async () => {
    const pending = Promise.withResolvers<PendingApproval[]>();
    answers["approvals.list"] = pending.promise;
    answers["projects.list"] = [{ id: "p" }];
    answers["settings.get"] = { defaultMode: "auto-accept-edits" };
    await pair();
    expect(getState().next).toMatchObject({ providerId: "claude-code", projectId: "p", mode: "auto-accept-edits" });
    computer.onEvent({ type: "thread.approvals", threadId: "t", approvals: [request("new")] });
    pending.resolve([request("old")]);
    await settled();
    expect(getState().approvals.map((a) => a.requestId)).toEqual(["new"]);
  });

  it("discards a provider refresh from a previous computer", async () => {
    await pair();
    const old = Promise.withResolvers<ProviderInfo[]>();
    answers["providers.list"] = old.promise;
    computer.onEvent({ type: "providers.changed" });
    answers["providers.list"] = [agent("codex")];
    await pair();
    old.resolve([agent("old")]);
    await settled();
    expect(getState().next.providerId).toBe("codex");
    expect(getState().providers.map((p) => p.id)).toEqual(["codex"]);
  });

  it("keeps the refreshed agents if the initial read finishes last", async () => {
    const old = Promise.withResolvers<ProviderInfo[]>();
    answers["providers.list"] = old.promise;
    await pair();
    answers["providers.list"] = [agent("codex")];
    computer.onEvent({ type: "providers.changed" });
    await settled();
    old.resolve([agent("old")]);
    await settled();
    expect(getState().next.providerId).toBe("codex");
  });

  it("uses late projects without undoing edits made while defaults load", async () => {
    const projects = Promise.withResolvers<unknown>();
    const settings = Promise.withResolvers<unknown>();
    answers["projects.list"] = projects.promise;
    answers["threads.list"] = [thread("latest")];
    answers["settings.get"] = settings.promise;
    await pair();
    set((s) => ({ next: { ...s.next, effort: "high", mode: "auto-accept-edits" } }));
    projects.resolve([{ id: "other" }, { id: "p" }]);
    settings.resolve({ defaultMode: "full-access", defaultEffort: "low" });
    await settled();
    expect(getState().next).toMatchObject({ projectId: "p", effort: "high", mode: "auto-accept-edits" });
  });

  it("ignores an older thread list and an older retry error", async () => {
    const old = Promise.withResolvers<Thread[]>();
    answers["threads.list"] = old.promise;
    await pair();
    const failed = Promise.withResolvers<Thread[]>();
    answers["threads.list"] = failed.promise;
    retryThreads();
    answers["threads.list"] = [thread("current")];
    retryThreads();
    await settled();
    old.resolve([thread("old")]);
    failed.reject(new Error("Late timeout"));
    await settled();
    expect(getState().threads.map((t) => t.id)).toEqual(["current"]);
    expect(getState().listError).toBeNull();
  });

  it("keeps the lists and settings from the new socket after a reconnect", async () => {
    const slow = Promise.withResolvers<unknown>();
    answers["settings.get"] = slow.promise.then(() => ({ defaultMode: "full-access" }));
    answers["projects.list"] = slow.promise.then(() => [{ id: "old" }]);
    answers["compare.list"] = slow.promise.then(() => [{ id: "old" }]);
    await pair();
    answers["settings.get"] = { defaultMode: "approval-required" };
    answers["projects.list"] = [{ id: "current" }];
    answers["compare.list"] = [];
    computer.connect();
    await settled();
    slow.resolve(null);
    await settled();
    expect(getState().projects.map((p) => p.id)).toEqual(["current"]);
    expect(getState().comparisons).toEqual([]);
    expect(getState().settings?.defaultMode).toBe("approval-required");
    expect(getState().next.mode).toBe("approval-required");
  });

  it("only connects the latest selection when the user switches back before the keys arrive", async () => {
    await pair();
    const first = getState().computerId!;
    await pair();
    const second = getState().computerId!;
    calls = [];
    await Promise.all([switchComputer(first), switchComputer(second), switchComputer(first)]);
    await settled();
    expect(getState().computerId).toBe(first);
    expect(calls.filter((c) => c.method === "threads.list")).toHaveLength(1);
  });

  it("unsubscribes a notification opened while the computer key is being read", async () => {
    await pair();
    const switching = switchComputer(getState().computerId!);
    const close = openThread("a");
    await switching;
    await settled();
    expect(calls.filter((c) => c.method === "threads.subscribe")).toHaveLength(1);
    close();
    expect(calls.filter((c) => c.method === "threads.unsubscribe")).toHaveLength(1);
    expect(getState().messages.a).toBeUndefined();
    computer.connect();
    await settled();
    expect(calls.filter((c) => c.method === "threads.subscribe")).toHaveLength(1);
  });

  it("ignores older reads after closing and reopening a thread", async () => {
    await pair();
    const before = Promise.withResolvers<unknown>();
    answers["threads.messages"] = before.promise;
    const close = openThread("a");
    await settled();
    close();
    answers["threads.messages"] = [{ id: "latest" }];
    const done = openThread("a");
    await settled();
    before.resolve([{ id: "old" }]);
    await settled();
    expect(getState().messages.a?.[0]?.id).toBe("latest");
    done();
  });

  it("keeps a successful retry when a previous read fails late", async () => {
    await pair();
    const before = Promise.withResolvers<unknown>();
    answers["threads.messages"] = before.promise;
    const close = openThread("a");
    await settled();
    answers["threads.messages"] = [{ id: "latest" }];
    retryThread("a");
    await settled();
    before.reject(new Error("Late failure"));
    await settled();
    expect(getState().loadErrors.a).toBeUndefined();
    close();
  });

  it("selects the latest project only after the first successful list", async () => {
    answers["projects.list"] = [{ id: "wrong" }, { id: "p" }];
    answers["threads.list"] = async () => { throw new Error("Timeout"); };
    await pair();
    expect(getState().next.projectId).toBeNull();
    answers["threads.list"] = [thread("latest")];
    retryThreads();
    await settled();
    expect(getState().next.projectId).toBe("p");
  });

  it("keeps an explicit no-project choice across a retry", async () => {
    answers["projects.list"] = [{ id: "p" }];
    answers["threads.list"] = async () => { throw new Error("Timeout"); };
    await pair();
    set({ projectPicked: true });
    answers["threads.list"] = [thread("latest")];
    retryThreads();
    await settled();
    expect(getState().next.projectId).toBeNull();
  });

  it("shows a failed message reload after reconnect and retries with two screens open", async () => {
    await pair();
    const close = openThread("a");
    const closeChanges = openThread("a");
    await settled();
    answers["threads.messages"] = async () => { throw new Error("Timeout"); };
    computer.connect();
    await settled();
    expect(getState().loadErrors.a).toBe("Timeout");
    answers["threads.messages"] = [{ id: "new" }];
    retryThread("a");
    await settled();
    expect(getState().loadErrors.a).toBeUndefined();
    expect(getState().messages.a?.[0]?.id).toBe("new");
    closeChanges();
    close();
  });

  it("recognizes interrupted contenders without a live subscription and stays neutral if unavailable", async () => {
    await pair();
    const idle = { ...thread("a"), status: "idle" as const };
    answers["threads.messages"] = [{ role: "assistant", parts: [{ kind: "text", text: "_Interrupted._" }] }];
    expect(await readOutcome(idle)).toBe("stopped");
    expect(getState().messages.a).toBeUndefined();
    expect(calls.some((c) => c.method === "threads.subscribe")).toBe(false);
    answers["threads.messages"] = [];
    expect(await readOutcome(idle)).toBeNull();
    answers["threads.messages"] = async () => { throw new Error("Timeout"); };
    expect(await readOutcome(idle)).toBeNull();
  });

  it("keeps comparisons through a failed refresh and removes only the deleted project", async () => {
    answers["compare.list"] = [{ id: "a", projectId: "p" }, { id: "b", projectId: "q" }];
    await pair();
    answers["compare.list"] = async () => { throw new Error("Timeout"); };
    computer.connect();
    await settled();
    expect(getState().comparisons.map((c) => c.id)).toEqual(["a", "b"]);
    computer.onEvent({ type: "project.deleted", projectId: "p" });
    expect(getState().comparisons.map((c) => c.id)).toEqual(["b"]);
  });

  it("retries a failed thread list without reconnecting or losing a draft", async () => {
    answers["threads.list"] = async () => { throw new Error("Timeout"); };
    await pair();
    expect(getState().listError).toBe("Timeout");
    setDraft("a", { text: "keep" });
    answers["threads.list"] = [thread("a")];
    retryThreads();
    await settled();
    expect(getState()).toMatchObject({ loaded: true, listError: null, threads: [{ id: "a" }], drafts: { a: { text: "keep" } } });
  });

  it("tracks comparison membership and clears it on a computer without Compare", async () => {
    const comparison = { id: "cmp", title: "Refactor", threadIds: ["a", "b"], projectId: "p", baseRef: "main", baseCommit: "abc", keptThreadId: null, createdAt: 1 };
    answers["compare.list"] = [comparison];
    await pair();
    expect(getState().comparisons).toEqual([comparison]);
    computer.onEvent({ type: "compare.updated", comparison: { ...comparison, keptThreadId: "a" } });
    expect(getState().comparisons.map((item) => item.keptThreadId)).toEqual(["a"]);
    computer.onEvent({ type: "compare.deleted", comparisonId: "cmp", leftThreadId: "a" });
    expect(getState().comparisons).toEqual([]);
    computer.onEvent({ type: "compare.updated", comparison });
    answers["compare.list"] = async () => { throw new Error("Unknown method"); };
    await pair();
    expect(getState().comparisons).toEqual([]);
    expect(getState().loaded).toBe(true);
  });

  it("loads the Baku and follows changes to its portrait", async () => {
    const baku = { id: "b", name: "Luna", look: { coat: "ink", mark: "moon" } } as import("@yume/protocol").Baku;
    answers["bakus.list"] = { bakus: [baku] };
    await pair();
    expect(getState().bakus).toEqual([baku]);
    computer.onEvent({ type: "baku.updated", baku: { ...baku, look: { coat: "rose", mark: "leaf" } } });
    expect(getState().bakus.map((b) => b.look.coat)).toEqual(["rose"]);
    computer.onEvent({ type: "baku.deleted", bakuId: "b" });
    expect(getState().bakus).toEqual([]);
  });

  it("come one by one, and never undo what was told meanwhile", async () => {
    let checked = (_: ProviderInfo[]) => {};
    answers = { ...answers, "threads.list": [thread("t")], "approvals.list": [request("old")], "providers.list": new Promise((resolve) => (checked = resolve)) };
    await pair();
    // The agents are still being looked for.
    expect(getState().threads.map((t) => t.id)).toEqual(["t"]);
    computer.onEvent({ type: "thread.approvals", threadId: "t", approvals: [request("new")] });
    checked([agent("claude-code")]);
    await settled();
    expect(getState().approvals.map((a) => a.requestId)).toEqual(["new"]);
  });

  it("prefers the phone model over the desktop model", async () => {
    answers = { ...answers, "settings.get": { defaultProviderId: "claude-code", defaultModelId: "desktop", mobileModel: { providerId: "codex", model: "phone" } } as Settings,
      "providers.list": [agent("claude-code"), agent("codex")] };
    await pair();
    expect(getState().next).toMatchObject({ providerId: "codex", model: "phone" });
  });

  it("leave the agent of the next thread alone while it can run", async () => {
    answers = { ...answers, "settings.get": { defaultProviderId: "codex" } as Settings, "providers.list": [agent("claude-code"), agent("codex", "checking")] };
    await pair();
    expect(getState().next).toMatchObject({ providerId: "codex", model: "codex-1" });
    // It is not installed after all.
    answers = { ...answers, "providers.list": [agent("claude-code"), agent("codex", "unavailable")] };
    computer.onEvent({ type: "providers.changed" });
    await settled();
    expect(getState().next).toMatchObject({ providerId: "claude-code", model: "claude-code-1" });
  });
});

it("archives a thread with the ones it started, their agents stopped", async () => {
  const list = [thread("parent"), { ...thread("child"), parentThreadId: "parent" }, { ...thread("old"), parentThreadId: "parent", archivedAt: 1 }];
  answers = { ...answers, "threads.list": list, "threads.settle": ({ threadId }: { threadId: string }) => ({ ...thread(threadId), archivedAt: 2 }) };
  await pair();
  await archiveThread(list[0]!);
  expect(calls.filter((c) => c.method === "threads.settle").map((c) => c.params)).toEqual([
    { threadId: "child", removeWorktree: false },
    { threadId: "parent", removeWorktree: false },
  ]);
  expect(getState().threads.filter((t) => !t.archivedAt)).toEqual([]);
});

it("stops archiving a family when another computer has taken over", async () => {
  const child = { ...thread("child"), parentThreadId: "parent" };
  const parent = thread("parent");
  const pending = Promise.withResolvers<Thread>();
  answers["threads.list"] = [parent, child];
  answers["threads.settle"] = pending.promise;
  await pair();
  const archive = archiveThread(parent);
  answers["threads.list"] = [thread("other")];
  answers["threads.settle"] = { ...parent, archivedAt: 2 };
  await pair();
  pending.resolve({ ...child, archivedAt: 1 });
  await expect(archive).rejects.toMatchObject({ code: "offline" });
  expect(calls.filter((c) => c.method === "threads.settle")).toHaveLength(1);
  expect(getState().threads.map((t) => t.id)).toEqual(["other"]);
});

it.each(["thread.deleted", "project.deleted"] as const)("releases the conversation and ignores late history after %s", async (type) => {
  answers["threads.list"] = [thread("t"), { ...thread("other"), projectId: "elsewhere" }];
  answers["approvals.list"] = [request("question")];
  const pending = Promise.withResolvers<unknown>();
  answers["threads.messages"] = pending.promise;
  answers["threads.failure"] = { error: "Try again" };
  answers["threads.queue"] = [{ id: "waiting" }];
  await pair();
  const close = openThread("t");
  await settled();
  setDraft("t", { text: "Removed" });
  setDraft("other", { text: "Keep me" });
  computer.onEvent(type === "thread.deleted" ? { type, threadId: "t", projectId: "p" } : { type, projectId: "p" });
  pending.resolve([{ id: "late" }]);
  await settled();
  const s = getState();
  expect(s.threads.map((t) => t.id)).toEqual(["other"]);
  expect(s.messages.t).toBeUndefined();
  expect(s.approvals).toEqual([]);
  expect(s.queues.t).toBeUndefined();
  expect(s.errors.t).toBeUndefined();
  expect(s.drafts.t).toBeUndefined();
  expect(savedTexts()).toEqual({ other: "Keep me" });
  expect(calls.filter((c) => c.method === "threads.unsubscribe")).toHaveLength(1);
  close();
  expect(calls.filter((c) => c.method === "threads.unsubscribe")).toHaveLength(1);
});

it("names the worktree branch without setting a manual thread title", async () => {
  await pair();
  answers["threads.create"] = thread("made");
  set({ next: { ...getState().next, projectId: "p", worktree: true } });
  setDraft(NEW_DRAFT, { text: "Fix login\nAdd coverage" });
  expect(await startThread()).toBe("made");
  const params = calls.find((c) => c.method === "threads.create")!.params;
  expect(params).toMatchObject({ workspace: "worktree", worktreeTitle: "Fix login" });
  expect(params).not.toHaveProperty("title");
  expect(calls.find((c) => c.method === "threads.send")!.params).toMatchObject({ text: "Fix login\nAdd coverage" });
});

it("drops an old agent's suggestion without losing typed text", async () => {
  const current = { ...thread("t"), providerId: "codex" };
  answers["threads.list"] = [current];
  await pair();
  computer.onEvent({ type: "reply.suggested", threadId: "t", messageId: "m", text: "Run tests" });
  computer.onEvent({ type: "thread.updated", thread: { ...current, title: "Build" } });
  expect(getState().suggestions.t?.text).toBe("Run tests");
  setDraft("t", { text: "My own draft" });
  computer.onEvent({ type: "thread.updated", thread: { ...current, providerId: "claude-code" } });
  expect(getState().suggestions.t).toBeUndefined();
  expect(getState().drafts.t?.text).toBe("My own draft");
});

describe("a message that could not leave", () => {
  const offline = () => Promise.reject(new Error("Not connected"));

  it("keeps the original and the follow-up on disk until the computer confirms delivery", async () => {
    await pair();
    const reply = Promise.withResolvers<unknown>();
    answers["threads.send"] = reply.promise;
    vi.useFakeTimers();
    try {
      setDraft("t", { text: "First" });
      const sent = sendDraft("t", "auto");
      setDraft("t", { text: "Second" });
      await vi.advanceTimersByTimeAsync(300);
      expect(savedTexts()).toEqual({ t: "First\n\nSecond" });
      reply.resolve({});
      await sent;
      expect(savedTexts()).toEqual({ t: "Second" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves the last few keystrokes as soon as the phone locks", async () => {
    await pair();
    await boot();
    setDraft("typing", { text: "Not finished yet" });
    phone.addEventListener.mock.calls.at(-1)![1]("background");
    expect(savedTexts()).toMatchObject({ typing: "Not finished yet" });
    phone.addEventListener.mock.calls.at(-1)![1]("active");
  });

  it("keeps follow-up edits and photos made while a worktree is created", async () => {
    await pair();
    const worktree = Promise.withResolvers<Thread>();
    answers["threads.create"] = worktree.promise;
    const picture = { uri: "file:second", name: "second.jpg", mime: "image/jpeg", dataBase64: "two" };
    setDraft(NEW_DRAFT, { text: "First" });
    const started = startThread();
    setDraft(NEW_DRAFT, { text: "Second", pictures: [picture] });
    worktree.resolve(thread("made"));
    expect(await started).toBe("made");
    await settled();
    expect(calls.find((c) => c.method === "threads.send")?.params).toMatchObject({ text: "First", attachments: [] });
    expect(getState().drafts.made).toMatchObject({ text: "Second", pictures: [picture], sending: false });
    expect(getState().drafts[NEW_DRAFT]).toBeUndefined();
  });

  it("restores both drafts if creating a worktree fails", async () => {
    await pair();
    answers["threads.create"] = offline;
    setDraft(NEW_DRAFT, { text: "First" });
    const started = startThread();
    setDraft(NEW_DRAFT, { text: "Second" });
    expect(await started).toBeNull();
    expect(getState().drafts[NEW_DRAFT]).toMatchObject({ text: "First\n\nSecond", sending: false });
  });

  it("does not restore a failed send after its thread has been deleted", async () => {
    await pair();
    answers["threads.send"] = offline;
    setDraft("t", { text: "First" });
    const sent = sendDraft("t", "auto");
    computer.onEvent({ type: "thread.deleted", threadId: "t", projectId: "p" });
    await sent;
    expect(getState().drafts.t?.text).toBeFalsy();
    expect(savedTexts()).not.toHaveProperty("t");
  });

  it("never sends the first message to a computer selected while creating a thread", async () => {
    await pair();
    const first = getState().computerId!;
    const worktree = Promise.withResolvers<Thread>();
    answers["threads.create"] = worktree.promise;
    setDraft(NEW_DRAFT, { text: "First" });
    const started = startThread();
    await pair();
    setDraft(NEW_DRAFT, { text: "Other" });
    worktree.resolve(thread("made"));
    expect(await started).toBeNull();
    expect(calls.some((c) => c.method === "threads.send")).toBe(false);
    expect(getState().threads).toEqual([]);
    expect(getState().drafts[NEW_DRAFT]).toEqual({ text: "Other", pictures: [] });
    await switchComputer(first);
    expect(getState().drafts[NEW_DRAFT]).toMatchObject({ text: "First", sending: false });
  });

  it("comes back before what was written since", async () => {
    await pair();
    answers = { ...answers, "threads.send": offline };
    setDraft("t", { text: "Fix the build" });
    const sent = sendDraft("t", "auto");
    expect(getState().drafts.t).toMatchObject({ text: "", sending: true });
    setDraft("t", { text: "Then the tests " });
    await sent;
    expect(getState().drafts.t).toMatchObject({ text: "Fix the build\n\nThen the tests ", sending: false, error: "Not connected" });
  });

  it("is found in the thread that was made for it", async () => {
    await pair();
    answers = { ...answers, "threads.create": thread("made"), "threads.send": offline };
    setDraft(NEW_DRAFT, { text: "Fix the build" });
    expect(await startThread()).toBe("made");
    await settled();
    expect(getState().drafts).toMatchObject({ [NEW_DRAFT]: undefined, made: { text: "Fix the build", error: "Not connected" } });
  });

  it("stays where it is while there is no thread", async () => {
    await pair();
    answers = { ...answers, "threads.create": offline };
    setDraft(NEW_DRAFT, { text: "Fix the build" });
    const first = startThread();
    // Tapped again meanwhile.
    expect(await startThread()).toBeNull();
    expect(await first).toBeNull();
    expect(calls.filter((c) => c.method === "threads.create")).toHaveLength(1);
    expect(getState().drafts[NEW_DRAFT]).toMatchObject({ text: "Fix the build", sending: false, error: "Not connected" });
  });
});

describe("saving a request id before delivery", () => {
  const picture = { uri: "file:original", name: "original.jpg", mime: "image/jpeg", dataBase64: "photo-data" };
  const sends = () => calls.filter(({ method }) => method === "threads.send");
  beforeEach(async () => {
    sendReceipts = true;
    await pair();
    draftWrites.mockClear();
    answers["threads.create"] = thread("made");
    answers["threads.send"] = { status: "started", turnId: "turn", messageId: "msg" };
  });

  it.each(["existing", "first", "photo"] as const)("waits for the exact marker before sending (%s)", async (kind) => {
    const id = getState().computerId!;
    const threadId = kind === "first" ? "made" : "t";
    const gate = Promise.withResolvers<void>();
    let marker: string | undefined;
    draftWrites.mockImplementation((value) => {
      const data = JSON.parse(value).computers?.[id]?.[threadId];
      if (!data?.requestId) return;
      marker = data.requestId;
      return gate.promise;
    });
    const onWire: (string | undefined)[] = [];
    answers["threads.send"] = () => { onWire.push(savedTexts()[threadId]?.requestId); return {}; };
    setDraft(kind === "first" ? NEW_DRAFT : threadId, { text: kind === "photo" ? "" : "First", pictures: [picture] });
    const sending = kind === "first" ? startThread() : sendDraft(threadId, "auto");
    await settled();
    const early = sends();
    const pending = getState().drafts[threadId]?.sending;
    gate.resolve();
    await sending;
    await settled();
    expect(early).toEqual([]);
    expect(pending).toBe(true);
    expect(marker).toMatch(/^[a-f0-9]{32}$/);
    expect(sends()).toMatchObject([{ params: { threadId, requestId: marker } }]);
    expect(onWire).toEqual([marker]);
    expect(JSON.stringify(draftWrites.mock.calls)).not.toMatch(/photo-data|original.jpg|file:original/);
    expect(savedTexts()).toEqual({});
  });

  it("keeps an older slow save from overwriting an accepted message", async () => {
    await boot();
    await settled();
    draftWrites.mockClear();
    const gate = Promise.withResolvers<void>();
    draftWrites.mockReturnValueOnce(gate.promise);
    setDraft("t", { text: "Old text" });
    const change = phone.addEventListener.mock.calls.at(-1)![1];
    change("background");
    change("active");
    setDraft("t", { text: "Send me" });
    const sent = sendDraft("t", "auto");
    await settled();
    const writes = draftWrites.mock.calls.length;
    const early = sends();
    gate.resolve();
    await sent;
    await settled();
    expect(writes).toBe(1);
    expect(early).toEqual([]);
    expect(sends()).toHaveLength(1);
    expect(savedTexts()).toEqual({});
    await boot();
    expect(getState().drafts.t).toBeUndefined();
  });

  it("waits for each thread's own write when two messages are sent together", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    draftWrites.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    setDraft("a", { text: "First" });
    const a = sendDraft("a", "auto");
    setDraft("b", { text: "Second" });
    const b = sendDraft("b", "auto");
    first.resolve();
    await settled();
    const firstBatch = sends();
    second.resolve();
    await Promise.all([a, b]);
    await settled();
    expect(firstBatch).toMatchObject([{ params: { threadId: "a" } }]);
    expect(sends()).toMatchObject([{ params: { threadId: "a" } }, { params: { threadId: "b" } }]);
    expect(savedTexts()).toEqual({});
  });

  it("does not deliver or restore a deleted thread when the marker finally reaches storage", async () => {
    const written = Promise.withResolvers<void>();
    draftWrites.mockReturnValueOnce(written.promise);
    setDraft("t", { text: "Deleted" });
    const sent = sendDraft("t", "auto");
    computer.onEvent({ type: "thread.deleted", threadId: "t", projectId: "p" });
    written.resolve();
    await sent;
    await settled();
    expect(sends()).toEqual([]);
    expect(savedTexts()).toEqual({});
    expect(getState().drafts.t).toBeUndefined();
  });

  it("restores the draft with later edits after a rejected write, and allows a manual retry", async () => {
    draftWrites.mockRejectedValueOnce(new Error("Private storage details"));
    setDraft("t", { text: "Original", pictures: [picture] });
    const sent = sendDraft("t", "auto");
    setDraft("t", { text: "  Follow-up  " });
    await sent;
    await settled();
    expect(sends()).toEqual([]);
    expect(getState().drafts.t).toMatchObject({ text: "Original\n\n  Follow-up  ", pictures: [picture], sending: false });
    expect(getState().drafts.t?.error).toBeTruthy();
    expect(getState().drafts.t?.error).not.toBe("Private storage details");
    expect(savedTexts()).toEqual({ t: "Original\n\n  Follow-up  " });
    await sendDraft("t", "auto");
    await settled();
    expect(sends()).toHaveLength(1);
    expect(getState().drafts.t?.error).toBeUndefined();
    expect(savedTexts()).toEqual({});
  });

  it("abandons a blocked delivery after switching computers and restores it only to its owner", async () => {
    const first = getState().computerId!;
    const gate = Promise.withResolvers<void>();
    draftWrites.mockReturnValueOnce(gate.promise);
    setDraft("t", { text: "A", pictures: [picture] });
    const sent = sendDraft("t", "auto");
    await pair();
    setDraft("t", { text: "B" });
    gate.resolve();
    await sent;
    await settled();
    expect(sends()).toEqual([]);
    expect(getState().drafts.t).toEqual({ text: "B", pictures: [] });
    await switchComputer(first);
    expect(getState().drafts.t).toMatchObject({ text: "A", pictures: [picture], sending: false });
  });
});

describe("send receipts", () => {
  const picture = { uri: "file:one", name: "private-photo.jpg", mime: "image/jpeg", dataBase64: "photo-data" };
  const extra = { ...picture, uri: "file:two", dataBase64: "extra-data" };
  const started = { status: "started", turnId: "turn", messageId: "msg" } satisfies SendResult;
  const queued = { status: "queued", turnId: "turn", queueId: "q", position: 1 } satisfies SendResult;
  const sends = () => calls.filter((c) => c.method === "threads.send").map((c) => c.params as RpcParams<"threads.send">);
  const checks = () => calls.filter((c) => c.method === "threads.receipt").map((c) => c.params);
  const timeout = async () => { throw new DaemonError("timeout", "Lost reply"); };
  const unreachable = async () => { throw new DaemonError("offline", "Offline"); };
  beforeEach(() => {
    sendReceipts = true;
    answers["threads.send"] = timeout;
    answers["threads.receipt"] = unreachable;
  });

  it("checks a timeout without resending and clears the error after a queued message has already drained", async () => {
    await pair();
    const receipt = Promise.withResolvers<SendResult>();
    answers["threads.receipt"] = receipt.promise;
    setDraft("t", { text: "First", pictures: [picture] });
    const sent = sendDraft("t", "queue");
    setDraft("t", { text: "  Second  ", pictures: [extra] });
    await settled();
    const requestId = sends()[0]!.requestId;
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(checks()).toEqual([{ threadId: "t", requestId }]);
    expect(getState().drafts.t).toMatchObject({ text: "First\n\n  Second  ", pictures: [picture, extra], error: "Lost reply" });
    setDraft("t", { text: "First\n\n  Second, edited  " });
    const retry = sendDraft("t", "steer");
    receipt.resolve(queued);
    await Promise.all([sent, retry]);
    await settled();
    expect(sends()).toHaveLength(1);
    expect(checks()).toHaveLength(1);
    expect(getState().drafts.t).toMatchObject({ text: "  Second, edited  ", pictures: [extra], sending: false });
    expect(getState().drafts.t?.error).toBeUndefined();
    expect(savedTexts()).toEqual({ t: "  Second, edited  " });
  });

  it("waits for a receipt before retrying and reuses the id across delivery modes only for the same payload", async () => {
    await pair();
    setDraft("t", { text: "First", pictures: [picture] });
    await sendDraft("t", "auto");
    await settled();
    expect(sends()[0]!.requestId).toMatch(/^[a-f0-9]{32}$/);
    await sendDraft("t", "steer");
    expect(sends()).toHaveLength(1);
    const receipt = Promise.withResolvers<null>();
    answers["threads.receipt"] = receipt.promise;
    answers["threads.send"] = started;
    const retry = sendDraft("t", "steer");
    const twice = sendDraft("t", "steer");
    expect(sends()).toHaveLength(1);
    receipt.resolve(null);
    await Promise.all([retry, twice]);
    expect(sends()).toHaveLength(2);
    expect(sends()[1]).toMatchObject({ text: "First", requestId: sends()[0]!.requestId });
    expect(getState().drafts.t?.error).toBeUndefined();
    setDraft("t", { text: "First", pictures: [picture] });
    await sendDraft("t", "auto");
    expect(sends()[2]!.requestId).not.toBe(sends()[1]!.requestId);
  });

  it.each(["text", "picture"] as const)("cancels a delayed manual retry after a %s edit and then uses a new id", async (edit) => {
    await pair();
    setDraft("t", { text: "Original", pictures: [picture] });
    await sendDraft("t", "auto");
    await settled();
    const receipt = Promise.withResolvers<null>();
    answers["threads.receipt"] = receipt.promise;
    answers["threads.send"] = started;
    const retry = sendDraft("t", "auto");
    setDraft("t", edit === "text" ? { text: "Edited" } : { pictures: [extra] });
    receipt.resolve(null);
    await retry;
    expect(sends()).toHaveLength(1);
    await sendDraft("t", "auto");
    expect(sends()).toHaveLength(2);
    expect(sends()[1]!.requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(sends()[1]!.requestId).not.toBe(sends()[0]!.requestId);
  });

  it("checks only the right computer after switching away and back and keeps rewritten content", async () => {
    await pair();
    const first = getState().computerId!;
    const lost = Promise.withResolvers<unknown>();
    answers["threads.send"] = lost.promise;
    setDraft("t", { text: "From A", pictures: [picture] });
    const sent = sendDraft("t", "auto");
    await settled();
    expect(sends()).toHaveLength(1);
    await pair();
    const second = getState().computerId!;
    setDraft("t", { text: "From B" });
    lost.reject(new DaemonError("offline", "Closed"));
    await sent;
    expect(checks()).toEqual([]);
    const receipt = Promise.withResolvers<SendResult>();
    answers["threads.receipt"] = receipt.promise;
    await switchComputer(first);
    await settled();
    expect(checks()).toEqual([{ threadId: "t", requestId: sends()[0]!.requestId }]);
    setDraft("t", { text: "Rewritten", pictures: [extra] });
    receipt.resolve(started);
    await settled();
    expect(getState().drafts.t).toMatchObject({ text: "Rewritten", pictures: [extra] });
    expect(getState().drafts.t?.error).toBeUndefined();
    await switchComputer(second);
    expect(getState().drafts.t?.text).toBe("From B");
    expect(sends()).toHaveLength(1);
  });

  it("never executes a delayed retry after switching away, even if the same computer is selected again", async () => {
    await pair();
    const first = getState().computerId!;
    setDraft("t", { text: "First" });
    await sendDraft("t", "auto");
    await settled();
    const receipt = Promise.withResolvers<null>();
    answers["threads.receipt"] = receipt.promise;
    answers["threads.send"] = started;
    const retry = sendDraft("t", "auto");
    await pair();
    await switchComputer(first);
    receipt.resolve(null);
    await retry;
    await settled();
    expect(sends()).toHaveLength(1);
    expect(getState().drafts.t?.text).toBe("First");
  });

  it("uses a receipt after the phone restarts during a send without storing photos or restoring a stale error", async () => {
    await pair();
    await boot();
    await settled();
    const lost = Promise.withResolvers<unknown>();
    answers["threads.send"] = lost.promise;
    setDraft("t", { text: "Original", pictures: [picture] });
    const sent = sendDraft("t", "auto");
    setDraft("t", { text: "  Then this  ", pictures: [extra] });
    phone.addEventListener.mock.calls.at(-1)![1]("background");
    await settled();
    const requestId = sends()[0]!.requestId!;
    expect(JSON.stringify(savedTexts())).toContain(requestId);
    expect(JSON.stringify(savedTexts())).not.toMatch(/photo-data|extra-data|file:|private-photo|dev_1|https:|jpeg/);
    answers["threads.receipt"] = started;
    await boot();
    await settled();
    lost.reject(new DaemonError("offline", "Old connection"));
    await sent;
    expect(checks()).toEqual([{ threadId: "t", requestId }]);
    expect(getState().drafts.t).toMatchObject({ text: "  Then this  ", pictures: [] });
    expect(getState().drafts.t?.error).toBeUndefined();
    expect(savedTexts()).toEqual({ t: "  Then this  " });
    expect(sends()).toHaveLength(1);
  });

  it("uses the original request id after a restart when the daemon did not accept the text", async () => {
    await pair();
    setDraft("t", { text: "Retry after boot" });
    await sendDraft("t", "auto");
    await settled();
    const requestId = sends()[0]!.requestId;
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    answers["threads.receipt"] = () => null;
    answers["threads.send"] = started;
    await boot();
    await settled();
    expect(sends()).toHaveLength(1);
    expect(getState().drafts.t?.text).toBe("Retry after boot");
    await sendDraft("t", "auto");
    expect(sends()[1]!.requestId).toBe(requestId);
    expect(savedTexts()).toEqual({});
  });

  it("drops a pending receipt and a delayed retry when their thread is deleted", async () => {
    await pair();
    const receipt = Promise.withResolvers<null>();
    answers["threads.receipt"] = receipt.promise;
    setDraft("t", { text: "Old" });
    await sendDraft("t", "auto");
    const retry = sendDraft("t", "auto");
    computer.onEvent({ type: "thread.deleted", threadId: "t", projectId: "p" });
    await settled();
    expect(savedTexts()).toEqual({});
    setDraft("t", { text: "New" });
    receipt.resolve(null);
    await retry;
    expect(sends()).toHaveLength(1);
    expect(getState().drafts.t).toEqual({ text: "New", pictures: [] });
  });

  it("does not bypass an outstanding receipt if the computer switches to an older daemon", async () => {
    await pair();
    setDraft("t", { text: "Sent once" });
    await sendDraft("t", "auto");
    await settled();
    sendReceipts = false;
    calls = [];
    await boot();
    await settled();
    await sendDraft("t", "auto");
    expect(sends()).toHaveLength(0);
    expect(checks()).toHaveLength(0);
    expect(getState().drafts.t?.text).toBe("Sent once");
    sendReceipts = true;
    answers["threads.receipt"] = started;
    computer.connect();
    await settled();
    expect(getState().drafts.t?.text).toBe("");
  });

  it("stores no stale request when the service rejects the message explicitly", async () => {
    await pair();
    answers["threads.send"] = async () => { throw new DaemonError("bad_request", "Too large"); };
    setDraft("t", { text: "Rejected" });
    await sendDraft("t", "auto");
    expect(getState().drafts.t).toMatchObject({ text: "Rejected", error: "Too large", sending: false });
    expect(savedTexts()).toEqual({ t: "Rejected" });
    expect(checks()).toEqual([]);
  });

  it("leaves older daemons alone even if history happens to contain the same text", async () => {
    sendReceipts = false;
    await pair();
    setDraft("t", { text: "Same" });
    await sendDraft("t", "auto");
    answers["threads.messages"] = [{ id: "another", role: "user", parts: [{ kind: "text", text: "Same" }] }];
    const close = openThread("t");
    computer.connect();
    await settled();
    expect(getState().drafts.t?.text).toBe("Same");
    expect(sends()[0]).not.toHaveProperty("requestId");
    expect(checks()).toEqual([]);
    close();
  });
});

describe("drafts on different computers", () => {
  const picture = { uri: "file:one", name: "one.jpg", mime: "image/jpeg", dataBase64: "photo-data" };

  it("isolates existing and new conversations with the same ids, including photos, errors and deletions", async () => {
    answers["threads.list"] = [thread("t")];
    await pair();
    const first = getState().computerId!;
    setDraft("t", { text: "Fix the bui" });
    setDraft("t", { text: "Fix the build", pictures: [picture], error: "Private error" });
    setDraft(NEW_DRAFT, { text: "New on A", pictures: [picture] });
    const original = getState().drafts;
    await pair();
    const second = getState().computerId!;
    expect(getState().drafts).toEqual({});
    setDraft("t", { text: "Other build" });
    setDraft(NEW_DRAFT, { text: "New on B" });
    computer.onEvent({ type: "thread.deleted", threadId: "t", projectId: "p" });
    expect(savedTexts(second)).toEqual({ new: "New on B" });
    expect(savedTexts(first)).toEqual({ t: "Fix the build", new: "New on A" });
    expect(kept.get("yume.drafts")).not.toMatch(/photo-data|Private error/);
    await switchComputer(first);
    expect(getState().drafts).toEqual(original);
    await boot();
    expect(getState().drafts).toEqual({ t: { text: "Fix the build", pictures: [] }, new: { text: "New on A", pictures: [] } });
    await switchComputer(second);
    expect(getState().drafts).toEqual({ new: { text: "New on B", pictures: [] } });
  });

  it("applies late confirmations and failures only to the original pending drafts", async () => {
    await pair();
    const first = getState().computerId!;
    const a = Promise.withResolvers<unknown>();
    answers["threads.send"] = a.promise;
    setDraft("t", { text: "Send A", pictures: [picture] });
    const sentA = sendDraft("t", "auto");
    setDraft("t", { text: "Then A" });
    await pair();
    const second = getState().computerId!;
    const b = Promise.withResolvers<unknown>();
    answers["threads.send"] = b.promise;
    setDraft("t", { text: "Send B" });
    const sentB = sendDraft("t", "auto");
    setDraft("t", { text: "Then B" });
    a.reject(new Error("A offline"));
    await sentA;
    expect(getState().drafts.t).toMatchObject({ text: "Then B", pictures: [], sending: true });
    expect(savedTexts(first)).toEqual({ t: "Send A\n\nThen A" });
    expect(savedTexts(second)).toEqual({ t: "Send B\n\nThen B" });
    await switchComputer(first);
    b.resolve({});
    await sentB;
    expect(getState().drafts.t).toMatchObject({ text: "Send A\n\nThen A", pictures: [picture], sending: false, error: "A offline" });
    await switchComputer(second);
    expect(getState().drafts.t).toMatchObject({ text: "Then B", pictures: [], sending: false });
    expect(savedTexts(second)).toEqual({ t: "Then B" });
  });

  it("adds photos selected before a switch to the original draft and ignores a forgotten destination", async () => {
    await pair();
    const first = getState().computerId!;
    const attach = () => setDraft("t", (before) => ({ pictures: [...before.pictures, picture] }), first);
    setDraft("t", { text: "A" });
    await pair();
    const second = getState().computerId!;
    setDraft("t", { text: "B" });
    attach();
    expect(getState().drafts.t).toEqual({ text: "B", pictures: [] });
    await switchComputer(first);
    expect(getState().drafts.t).toEqual({ text: "A", pictures: [picture] });
    await forgetComputer(first);
    attach();
    expect(getState().computerId).toBe(second);
    expect(getState().drafts.t).toEqual({ text: "B", pictures: [] });
    expect(savedTexts(first)).toEqual({});
  });

  it("does not apply an obsolete send when a thread id is reused", async () => {
    await pair();
    const old = Promise.withResolvers<unknown>();
    answers["threads.send"] = old.promise;
    setDraft("t", { text: "Old" });
    const previous = sendDraft("t", "auto");
    computer.onEvent({ type: "thread.deleted", threadId: "t", projectId: "p" });
    computer.onEvent({ type: "thread.updated", thread: thread("t") });
    const next = Promise.withResolvers<unknown>();
    answers["threads.send"] = next.promise;
    setDraft("t", { text: "New" });
    const current = sendDraft("t", "auto");
    old.reject(new Error("Too late"));
    await previous;
    expect(savedTexts()).toEqual({ t: "New" });
    expect(getState().drafts.t).toMatchObject({ text: "", sending: true });
    next.resolve({});
    await current;
    expect(savedTexts()).toEqual({});
  });

  it("keeps the active draft on re-pairing but erases a forgotten computer even if a send fails later", async () => {
    await pair();
    const first = getState().computers[0]!;
    setDraft("t", { text: "A", pictures: [picture] });
    await addComputer({ computer: { ...first, deviceId: "replacement" }, token: "replacement-key" });
    expect(getState().drafts.t).toEqual({ text: "A", pictures: [picture] });
    const result = Promise.withResolvers<unknown>();
    answers["threads.send"] = result.promise;
    const sent = sendDraft("t", "auto");
    await pair();
    setDraft("t", { text: "B" });
    await forgetComputer(first.id);
    result.reject(new Error("Gone"));
    await sent;
    expect(savedTexts(first.id)).toEqual({});
    expect(getState().drafts.t).toEqual({ text: "B", pictures: [] });
    await addComputer({ computer: first, token: "new-key" });
    expect(getState().drafts).toEqual({});
    expect(kept.get("yume.drafts")).not.toMatch(/replacement|new-key|dev_1|https:/);
  });

  it("migrates a flat cache once for the only known computer", async () => {
    await pair();
    const first = getState().computers[0]!;
    kept.set("yume.computers", JSON.stringify([first]));
    kept.set("yume.drafts", JSON.stringify({ t: "Legacy", new: "Start" }));
    await boot();
    expect(savedTexts(first.id)).toEqual({ t: "Legacy", new: "Start" });
    await pair();
    expect(getState().drafts).toEqual({});
    await boot();
    expect(getState().drafts).toEqual({});
    await switchComputer(first.id);
    expect(getState().drafts.t?.text).toBe("Legacy");
  });

  it("preserves ambiguous old text separately without assigning it after a computer is removed", async () => {
    await pair();
    const first = getState().computerId!;
    await pair();
    kept.set("yume.computers", JSON.stringify(getState().computers.slice(0, 2)));
    kept.set("yume.drafts", JSON.stringify({ t: "Unattributed", new: "Private", bad: {} }));
    await boot();
    expect(getState().drafts).toEqual({});
    await switchComputer(first);
    expect(getState().drafts).toEqual({});
    setDraft("t", { text: "Current" });
    await forgetComputer(first);
    await boot();
    expect(getState().drafts).toEqual({});
    expect(JSON.parse(kept.get("yume.drafts")!).unassigned).toEqual({ t: "Unattributed", new: "Private" });
  });
});
