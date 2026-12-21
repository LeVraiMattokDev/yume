import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DaemonEvent, PendingApproval } from "@yume/protocol";

/** The fake daemon opens when the test says so, like a slow first connection. */
const daemon = vi.hoisted(() => ({
  open: null as null | (() => void),
  emit: null as null | ((e: DaemonEvent) => void),
  approvals: [] as PendingApproval[],
  usageModels: null as null | (() => Promise<unknown>),
}));

vi.mock("../lib/connection.ts", () => ({
  isTauri: () => false,
  resolveConnection: async () => ({ url: "ws://127.0.0.1:7421/ws", token: "t" }),
  saveConnection: () => undefined,
}));

vi.mock("../lib/daemon-client.ts", () => ({
  DaemonClient: class {
    status: { state: string; daemon?: unknown } = { state: "idle" };
    private statusFns = new Set<(s: unknown) => void>();
    private openFns = new Set<() => void>();
    onStatus(fn: (s: unknown) => void) {
      this.statusFns.add(fn);
      return () => this.statusFns.delete(fn);
    }
    onEvent(fn: (e: DaemonEvent) => void) {
      daemon.emit = fn;
    }
    onOpen(fn: () => void) {
      this.openFns.add(fn);
    }
    // Like the real client: the status turns "open", then the open listeners run.
    connect() {
      daemon.open = () => {
        this.status = { state: "open", daemon: { version: "0.0.0", mode: "local", hostname: "test" } };
        for (const fn of [...this.statusFns]) fn(this.status);
        for (const fn of this.openFns) fn();
      };
    }
    close() {}
    async call(method: string) {
      if (method === "projects.list") return [{ id: "prj_1", name: "Yume", path: "/p", scratch: false, createdAt: 0, updatedAt: 0 }];
      if (method === "settings.get") return null;
      if (method === "approvals.list") return daemon.approvals;
      if (method === "usage.models" && daemon.usageModels) return daemon.usageModels();
      return [];
    }
  },
}));

/** A device with no trace of an earlier run: only the daemon's history decides, once it answers. */
async function startFresh(saved: Record<string, unknown> = {}) {
  const data = new Map<string, string>(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  vi.resetModules();
  const store = await import("./store.ts");
  // The app stays on the startup screen until the daemon accepts the connection.
  const booted = store.boot();
  const connect = async () => {
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.open!();
    await booted;
    await vi.waitFor(() => expect(store.getState().projects).toHaveLength(1));
  };
  return { store, connect };
}

beforeEach(() => {
  daemon.open = null;
  daemon.approvals = [];
  daemon.usageModels = null;
});

describe("What's new after an update", () => {
  it("shows right away when nothing is in front", async () => {
    const { store, connect } = await startFresh();
    await connect();
    expect(store.getState().screen).toBe("whatsNew");
    expect(store.getState().whatsNew.length).toBeGreaterThan(0);
  });

  it("waits for the MCP window to close, so Escape never closes both", async () => {
    const { store, connect } = await startFresh();
    store.openMcp();
    await connect();
    expect(store.getState().mcpOpen).toBe(true);
    expect(store.getState().screen).toBeNull();
    store.openMcp(false);
    expect(store.getState().screen).toBe("whatsNew");
  });

  it("keeps waiting when Settings hands over to the MCP window", async () => {
    const { store, connect } = await startFresh();
    store.openScreen("settings");
    await connect();
    expect(store.getState().screen).toBe("settings");
    store.openMcp();
    expect(store.getState()).toMatchObject({ screen: null, mcpOpen: true });
    store.openMcp(false);
    expect(store.getState().screen).toBe("whatsNew");
  });

  it("does not come back once dismissed", async () => {
    const { store, connect } = await startFresh();
    store.openScreen("usage");
    await connect();
    store.openScreen(null);
    expect(store.getState().screen).toBe("whatsNew");
    store.dismissWhatsNew();
    store.openMcp();
    store.openMcp(false);
    expect(store.getState().screen).toBeNull();
  });
});

describe("Tools panel", () => {
  it("reopens on Changes for someone who had the 0.2.2 Git panel open", async () => {
    const { store } = await startFresh({ "yume.panels": { git: true, terminal: true } });
    expect(store.getState().panels).toEqual({ tools: true, terminal: true });
    expect(store.getState().tool).toBe("git");
  });

  it("starts closed on Files on a fresh device", async () => {
    const { store } = await startFresh();
    expect(store.getState().panels).toEqual({ tools: false, terminal: false });
    expect(store.getState().tool).toBe("files");
  });

  it("toggles from the shortcut, switches from the tab bar", async () => {
    const { store } = await startFresh();
    store.openTool("browser");
    expect(store.getState()).toMatchObject({ tool: "browser", panels: { tools: true } });
    store.openTool("git", false);
    expect(store.getState()).toMatchObject({ tool: "git", panels: { tools: true } });
    store.openTool("git", false);
    expect(store.getState().panels.tools).toBe(true);
    store.openTool("git");
    expect(store.getState().panels.tools).toBe(false);
    store.openTool("git");
    expect(store.getState()).toMatchObject({ tool: "git", panels: { tools: true } });
  });
});

describe("Message opened from the search", () => {
  it("jumps to the message, unless another thread was opened meanwhile", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const hit = { threadId: "thr_1", messageId: "msg_1", match: "Café" };
    await store.openMessage(hit);
    expect(store.getState()).toMatchObject({ activeThreadId: "thr_1", jump: hit });
    store.endJump();

    const slow = store.openMessage(hit);
    await store.selectThread("thr_2");
    await slow;
    expect(store.getState()).toMatchObject({ activeThreadId: "thr_2", jump: null });
  });
});

describe("Requests waiting for an answer", () => {
  const ask = (threadId: string, requestId: string, createdAt: number): PendingApproval => ({ threadId, turnId: "trn_1", requestId, toolName: "Bash", title: "Run tests", createdAt });

  it("starts from the daemon's list, again after a reconnection, and follows its events", async () => {
    daemon.approvals = [ask("thr_1", "r1", 1), ask("thr_2", "r2", 2)];
    const { store, connect } = await startFresh();
    const ids = () => store.getState().approvals.map((a) => a.requestId);
    await connect();
    expect(ids()).toEqual(["r1", "r2"]);

    daemon.emit!({ type: "thread.approvals", threadId: "thr_1", approvals: [ask("thr_1", "r1", 1), ask("thr_1", "r3", 3)] });
    expect(ids()).toEqual(["r1", "r2", "r3"]);
    daemon.emit!({ type: "thread.approvals", threadId: "thr_1", approvals: [] });
    expect(ids()).toEqual(["r2"]);

    // Answered elsewhere while this client was away.
    daemon.approvals = [ask("thr_3", "r4", 4)];
    daemon.open!();
    await vi.waitFor(() => expect(ids()).toEqual(["r4"]));
  });

  it("drops a request as soon as it is answered here", async () => {
    daemon.approvals = [ask("thr_1", "r1", 1), ask("thr_1", "r2", 2)];
    const { store, connect } = await startFresh();
    await connect();
    await store.respondApproval("thr_1", "r1", "allow");
    expect(store.getState().approvals.map((a) => a.requestId)).toEqual(["r2"]);
  });
});

describe("Usage per model", () => {
  const report = (period: string, turns = 1) => ({ period, since: null, turns, costUsd: null, models: [], pricesAsOf: "2026-12-19" });
  /** usage.models answers when the test says so, in any order. */
  const slowDaemon = () => {
    const answers: ((r: unknown) => void)[] = [];
    daemon.usageModels = () => new Promise((r) => answers.push(r));
    return answers;
  };

  it("tells a failed report from one still loading, and retries", async () => {
    const { store, connect } = await startFresh();
    await connect();
    // A daemon older than 0.2.3 does not know the method.
    daemon.usageModels = () => Promise.reject(new Error("Unknown method: usage.models"));
    await store.loadUsageReport("30d");
    expect(store.getState()).toMatchObject({ usageReport: null, usageReportError: "Unknown method: usage.models" });

    let answer!: (r: unknown) => void;
    daemon.usageModels = () => new Promise((r) => (answer = r));
    const retry = store.loadUsageReport();
    // While retrying: loading again, the old error is gone.
    expect(store.getState()).toMatchObject({ usageReport: null, usageReportError: null });
    answer(report("30d"));
    await retry;
    expect(store.getState()).toMatchObject({ usageReport: { period: "30d" }, usageReportError: null });
  });

  it("keeps the report of the same period when a refresh fails", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.usageModels = async () => report("7d");
    await store.loadUsageReport("7d");
    daemon.usageModels = () => Promise.reject(new Error("Connection lost"));
    await store.loadUsageReport("7d");
    expect(store.getState()).toMatchObject({ usageReport: { period: "7d" }, usageReportError: "Connection lost" });
    // Another period: the 7 day report would be wrong there.
    await store.loadUsageReport("all");
    expect(store.getState()).toMatchObject({ usageReport: null, usageReportError: "Connection lost" });
  });

  it("never shows the figures of the previous period under the new one", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.usageModels = async () => report("7d");
    await store.loadUsageReport("7d");
    expect(store.getState().usageReport).toMatchObject({ period: "7d" });

    const answers = slowDaemon();
    const month = store.loadUsageReport("30d");
    // While 30 days load: no 7 day figures under the 30 day tab.
    expect(store.getState()).toMatchObject({ usagePeriod: "30d", usageReport: null });
    // A quick change to all time, which answers first; the late 30 day answer is dropped.
    const all = store.loadUsageReport("all");
    answers[1]!(report("all"));
    await all;
    answers[0]!(report("30d"));
    await month;
    expect(store.getState()).toMatchObject({ usagePeriod: "all", usageReport: { period: "all" } });
  });

  it("keeps the newest answer when the same period is asked twice", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const answers = slowDaemon();
    const first = store.loadUsageReport("7d");
    const second = store.loadUsageReport("7d");
    answers[1]!(report("7d", 2));
    await second;
    answers[0]!(report("7d", 1));
    await first;
    expect(store.getState().usageReport).toMatchObject({ period: "7d", turns: 2 });
  });
});
