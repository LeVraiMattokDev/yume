import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Baku, Comparison, DaemonEvent, DaemonInfo, GitStatus, Message, PendingApproval, Thread } from "@yume/protocol";
import { groupParts } from "../lib/work.ts";
import { computerIdFor, draftStorageKey } from "./draft-storage.ts";

type Answer = (params: Record<string, unknown>) => unknown;
const home = { url: "ws://127.0.0.1:7421/ws", token: "t" };
const homeDrafts = await draftStorageKey(home);
const homeId = await computerIdFor(home);

/** The fake daemon opens when the test says so, like a slow first connection; `answers` replaces its replies per method. */
const daemon = vi.hoisted(() => ({
  open: null as null | (() => void),
  lose: null as null | ((retryInMs: number) => void),
  /** Times the app looked for it, which starts it in the desktop app. */
  sought: 0,
  desktop: false,
  draftPreview: false,
  sendReceipts: false,
  emit: null as null | ((e: DaemonEvent) => void),
  approvals: [] as PendingApproval[],
  usageAnswer: null as null | (() => Promise<unknown>),
  answers: {} as Record<string, Answer>,
}));

vi.mock("../lib/connection.ts", () => ({
  isTauri: () => daemon.desktop,
  loadSavedConnection: () => null,
  resolveConnection: async () => (daemon.sought++, home),
  saveConnection: () => undefined,
}));

vi.mock("../lib/daemon-client.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/daemon-client.ts")>(),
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
        this.status = { state: "open", daemon: { version: "0.0.0", mode: "local", hostname: "test", draftPreview: daemon.draftPreview, sendReceipts: daemon.sendReceipts } };
        for (const fn of [...this.statusFns]) fn(this.status);
        for (const fn of this.openFns) fn();
      };
      daemon.lose = (retryInMs) => {
        this.status = { state: "closed" };
        for (const fn of [...this.statusFns]) fn({ state: "closed", reason: "Unreachable", retryInMs });
      };
    }
    wake() {
      this.connect();
    }
    close() {}
    async call(method: string, params: Record<string, unknown>) {
      if (daemon.answers[method]) return daemon.answers[method](params);
      if (method === "projects.list") return [{ id: "prj_1", name: "Yume", path: "/p", scratch: false, createdAt: 0, updatedAt: 0 }];
      if (method === "settings.get") return null;
      if (method === "approvals.list") return daemon.approvals;
      if (method === "usage.report" && daemon.usageAnswer) return daemon.usageAnswer();
      return [];
    }
  },
}));

/** A device with no trace of an earlier run: only the daemon's history decides, once it answers. */
async function startFresh(saved: Record<string, unknown> = {}) {
  const data = new Map<string, string>(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.resetModules();
  const store = await import("./store.ts");
  // A debounced write must not run against the next test's localStorage.
  onTestFinished(store.flushDrafts);
  // The app stays on the startup screen until the daemon accepts the connection.
  const booted = store.boot();
  const connect = async () => {
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.open!();
    await booted;
    await vi.waitFor(() => expect(store.getState().projects).toHaveLength(1));
  };
  return { store, connect, data };
}

async function switchComputer(store: typeof import("./store.ts"), target: { url: string; token: string }) {
  const change = store.connectTo(target);
  daemon.open!();
  expect(await change).toBeNull();
  await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
}

describe("star invitation after accepted drafts", () => {
  it("does not display an old computer's invitation after a switch during the check", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (starred: boolean) => void;
    daemon.answers["github.yumeStar"] = () => new Promise<boolean>((resolve) => (finish = resolve));
    for (let i = 0; i < 3; i++) store.promptAccepted();
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    finish(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().starInvite).toBe(false);
  });

  it.each([true, false])("checks GitHub once (already starred: %s)", async (starred) => {
    const { store, connect } = await startFresh();
    await connect();
    const check = vi.fn(() => starred);
    daemon.answers["github.yumeStar"] = check;
    const submit = async () => {
      store.setComposerDraft("thr_1", { text: "Hello" });
      await store.sendDraft("thr_1");
    };
    daemon.answers["threads.send"] = () => Promise.reject(new Error("busy"));
    await submit();
    daemon.answers["threads.send"] = () => ({ status: "queued" });
    await submit();
    await submit();
    expect(check).not.toHaveBeenCalled();
    await submit();
    await vi.waitFor(() => expect(store.getState().starInvite).toBe(!starred));
    expect(check).toHaveBeenCalledWith({ action: "check" });
    store.set({ starInvite: false });
    await submit();
    expect(check).toHaveBeenCalledTimes(1);
    expect(store.getState().starInvite).toBe(false);
  });
});

beforeEach(() => {
  daemon.open = null;
  daemon.sought = 0;
  daemon.desktop = false;
  daemon.draftPreview = false;
  daemon.sendReceipts = false;
  daemon.approvals = [];
  daemon.usageAnswer = null;
  daemon.answers = {};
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

describe("Whether the service runs on this computer", () => {
  it("takes a local address and a service in local mode", async () => {
    const { store } = await startFresh();
    const here = (url: string, mode?: DaemonInfo["mode"]) => store.isHere({ target: { url, token: "t" }, daemon: mode ? ({ mode } as DaemonInfo) : null });
    for (const url of ["ws://127.0.0.1:7420/ws", "ws://localhost:7420/ws", "ws://[::1]:7420/ws"]) expect(here(url, "local"), url).toBe(true);
    expect(here("wss://my-pc.tail1234.ts.net/ws", "local")).toBe(false);
    // Through an SSH tunnel.
    expect(here("ws://127.0.0.1:7420/ws", "remote")).toBe(false);
    expect(here("ws://127.0.0.1:7420/ws")).toBe(false);
  });
});

describe("Tools panel", () => {
  it("reopens on Changes for someone who had the 0.2.2 Git panel open", async () => {
    const { store } = await startFresh({ "yume.panels": { git: true, terminal: true } });
    expect(store.getState().panels).toEqual({ tools: true, terminal: true });
    expect(store.getState().tool).toBe("git");
  });

  it("starts closed on the Overview on a fresh device", async () => {
    const { store } = await startFresh();
    expect(store.getState().panels).toEqual({ tools: false, terminal: false });
    expect(store.getState().tool).toBe("overview");
  });

  it("comes back open on the same tab after a restart", async () => {
    const restart = ({ data }: { data: Map<string, string> }) =>
      startFresh(Object.fromEntries(["yume.panels", "yume.tool"].map((key) => [key, JSON.parse(data.get(key)!)])));
    const first = await startFresh();
    first.store.openTool("browser", false);
    const second = await restart(first);
    expect(second.store.getState()).toMatchObject({ tool: "browser", panels: { tools: true } });
    second.store.openTool("overview", false);
    second.store.togglePanel("tools");
    expect((await restart(second)).store.getState()).toMatchObject({ tool: "overview", panels: { tools: false } });
  });

  it("opens the history of Changes on a commit picked in the Overview", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.set({ activeThreadId: "a" });
    store.openTool("overview", false);
    const commit = { hash: "f".repeat(40), author: "Ada", subject: "feat: one", timestamp: 1 };
    store.showCommit("a", commit);
    expect(store.getState()).toMatchObject({ tool: "git", panels: { tools: true }, gitHistoryThreadId: "a", gitHistoryCommit: commit });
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

  it("lets the Changes shortcut leave history before it toggles the panel", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.set({ activeThreadId: "a" });
    store.openTool("git");
    store.set({ gitHistoryThreadId: "a" });
    store.openTool("git");
    expect(store.getState()).toMatchObject({ gitHistoryThreadId: null, panels: { tools: true } });
    store.openTool("git");
    expect(store.getState().panels.tools).toBe(false);
  });

  it("goes back to live changes when the palette, branch or tab requests the open tool again", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.set({ activeThreadId: "a" });
    store.openTool("git", false);
    for (const path of [null, "a.txt"]) {
      if (path) store.showDiff("a", path, false);
      store.set({ gitHistoryThreadId: "a" });
      store.openTool("git", false);
      expect(store.getState().panels.tools).toBe(true);
      expect(store.getState().gitHistoryThreadId).toBeNull();
      expect(store.getState().diffFile.a?.path).toBe(path ?? undefined);
    }
  });

  it("keeps history on unrelated actions and leaves it for a live diff, a different thread or a closed tool", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.set({ activeThreadId: "a" });
    store.openTool("git", false);
    store.set({ gitHistoryThreadId: "a" });
    store.showDiff("b", "b.txt", false);
    store.togglePanel("terminal");
    expect(store.getState().gitHistoryThreadId).toBe("a");
    store.showDiff("a", "a.txt", false);
    expect(store.getState().gitHistoryThreadId).toBeNull();

    store.set({ gitHistoryThreadId: "a" });
    store.set({ activeThreadId: "b" });
    store.set({ activeThreadId: "a" });
    expect(store.getState().gitHistoryThreadId).toBeNull();
    store.set({ gitHistoryThreadId: "a" });
    store.openTool("files", false);
    expect(store.getState().gitHistoryThreadId).toBeNull();
    store.openTool("git", false);
    store.set({ gitHistoryThreadId: "a" });
    store.togglePanel("tools", false);
    expect(store.getState().gitHistoryThreadId).toBeNull();
  });
});

describe("Changes status", () => {
  const status = (at: number): GitStatus => ({ isRepo: true, branch: "main", upstream: null, ahead: 0, behind: 0, files: [], at });

  it("records a read error, keeps the last snapshot and clears the error on retry", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers["git.status"] = () => { throw new Error("Git is busy"); };
    await store.refreshGit("thr_1");
    expect(store.getState().gitErrors.thr_1).toBe("Git is busy");
    expect(store.getState().git.thr_1).toBeUndefined();

    daemon.answers["git.status"] = () => status(1);
    await store.refreshGit("thr_1");
    expect(store.getState().gitErrors.thr_1).toBeUndefined();

    daemon.answers["git.status"] = () => { throw new Error("Git is busy again"); };
    await store.refreshGit("thr_1");
    expect(store.getState().gitErrors.thr_1).toBe("Git is busy again");
    expect(store.getState().git.thr_1).toEqual(status(1));
  });

  it("ignores a slow status that arrives after the latest refresh", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let resolve!: (value: GitStatus) => void;
    daemon.answers["git.status"] = () => new Promise<GitStatus>((done) => { resolve = done; });
    const old = store.refreshGit("thr_1");
    daemon.answers["git.status"] = () => status(2);
    await store.refreshGit("thr_1");
    resolve(status(1));
    await old;
    expect(store.getState().git.thr_1).toEqual(status(2));
  });

  it("publishes a finished status while the next poll is still pending", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const resolve: ((value: GitStatus) => void)[] = [];
    daemon.answers["git.status"] = () => new Promise<GitStatus>((done) => resolve.push(done));
    const first = store.refreshGit("thr_1");
    const second = store.refreshGit("thr_1");
    resolve[0]!(status(1));
    await first;
    expect(store.getState().git.thr_1).toEqual(status(1));
    resolve[1]!(status(2));
    await second;
    expect(store.getState().git.thr_1).toEqual(status(2));
  });

  it("follows the thread on screen with the tools closed", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers["git.status"] = () => status(1);
    await store.selectThread("thr_1");
    expect(store.getState().panels.tools).toBe(false);
    await vi.waitFor(() => expect(store.getState().git.thr_1).toEqual(status(1)));
    daemon.answers["git.status"] = () => status(2);
    daemon.emit!({ type: "git.changed", threadId: "thr_1" });
    await vi.waitFor(() => expect(store.getState().git.thr_1).toEqual(status(2)));
  });
});

describe("Message opened from the search", () => {
  it.each(["another match", "a fresh selection", "a different connection"])("ignores a late jump after %s in the same thread", async (action) => {
    const { store, connect } = await startFresh();
    await connect();
    let release!: (messages: Message[]) => void;
    daemon.answers["threads.messages"] = () => new Promise<Message[]>((done) => { release = done; });
    const first = store.openMessage({ threadId: "thr_1", messageId: "msg_1", match: "old" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    daemon.answers["threads.messages"] = () => [];
    const next = { threadId: "thr_1", messageId: "msg_2", match: "latest" };
    if (action === "another match") await store.openMessage(next);
    if (action === "a fresh selection") await store.selectThread("thr_1");
    if (action === "a different connection") store.set({ connection: { ...store.getState().connection } });
    release([]);
    await first;
    expect(store.getState().jump).toEqual(action === "another match" ? next : null);
  });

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

  it("merges live requests into a slow reconnect list without losing other threads or restoring expired requests", async () => {
    daemon.approvals = [ask("b", "answered-elsewhere", 1)];
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (list: PendingApproval[]) => void;
    daemon.answers["approvals.list"] = () => new Promise<PendingApproval[]>((resolve) => (finish = resolve));
    daemon.open!();
    daemon.emit!({ type: "thread.approvals", threadId: "a", approvals: [ask("a", "new", 5)] });
    daemon.emit!({ type: "thread.approvals", threadId: "c", approvals: [] });
    finish([ask("a", "old", 2), ask("c", "expired", 3), ask("d", "waiting", 4)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().approvals.map((a) => a.requestId)).toEqual(["waiting", "new"]);
  });

  it("keeps a local answer while loading the other requests in the same thread", async () => {
    daemon.approvals = [ask("a", "first", 1)];
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (list: PendingApproval[]) => void;
    daemon.answers["approvals.list"] = () => new Promise<PendingApproval[]>((resolve) => (finish = resolve));
    daemon.open!();
    await store.respondApproval("a", "first", "deny");
    finish([ask("a", "first", 1), ask("a", "second", 2)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.getState().approvals.map((a) => a.requestId)).toEqual(["second"]);
  });

  it("drops pending and postponed requests with deleted threads and projects", async () => {
    daemon.answers["threads.list"] = () => [{ id: "a", projectId: "prj_1" }, { id: "b", projectId: "prj_1" }];
    daemon.approvals = [ask("a", "first", 1), ask("b", "second", 2)];
    const { store, connect } = await startFresh();
    await connect();
    store.postponeApproval("first");
    store.postponeApproval("second");
    daemon.emit!({ type: "thread.deleted", threadId: "a", projectId: "prj_1" });
    expect(store.getState()).toMatchObject({ approvals: [ask("b", "second", 2)], laterApprovals: ["second"] });
    daemon.emit!({ type: "project.deleted", projectId: "prj_1" });
    expect(store.getState()).toMatchObject({ approvals: [], laterApprovals: [] });
  });

  it("asks again and again a daemon too old to announce them", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", title: "Old", status: "running", archivedAt: null, updatedAt: 1 }];
      const { store, connect } = await startFresh();
      await connect();
      expect(store.getState().approvals).toEqual([]);
      daemon.approvals = [ask("thr_1", "r1", 1)];
      await vi.advanceTimersByTimeAsync(3000);
      expect(store.getState().approvals.map((a) => a.requestId)).toEqual(["r1"]);
      // Answered from another window.
      daemon.approvals = [];
      await vi.advanceTimersByTimeAsync(3000);
      expect(store.getState().approvals).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("A service that does not answer", () => {
  const remote = { url: "wss://other.example/ws", token: "other" };

  it("does not forward a Baku message to a different computer if its conversation was still loading", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const baku = { id: "baku_1", name: "Momo", threadId: "thr_b" } as Baku;
    let finish!: (messages: unknown[]) => void;
    daemon.answers["threads.messages"] = () => new Promise((resolve) => (finish = resolve));
    const draft = { text: "@Momo Check this", files: [{ name: "notes.txt", mime: "text/plain", size: 1, dataBase64: "QQ==" }] };
    store.setComposerDraft(store.NEW_DRAFT, draft);
    const sent = store.sendDraft(store.NEW_DRAFT, "auto", askBaku(store.NEW_DRAFT, baku));
    await vi.waitFor(() => expect(finish).toBeDefined());
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    const send = vi.fn(() => ({ status: "started", turnId: "turn_1" }));
    daemon.answers["threads.send"] = send;
    finish([]);
    await sent;
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
    await switchComputer(store, home);
    expect(store.getState().drafts[store.NEW_DRAFT]).toEqual(draft);
    expect(store.getState().sending[store.NEW_DRAFT]).toBeUndefined();
  });

  it("keeps the new computer's Bakus when the old list fails late", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const { getBakus, loadBakus } = await import("./bakus.ts");
    let fail!: (err: Error) => void;
    daemon.answers["bakus.list"] = () => new Promise((_, reject) => (fail = reject));
    const pending = loadBakus().catch(() => {});
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    daemon.answers["bakus.list"] = () => ({ bakus: [{ id: "baku_2" }], states: [], browser: null });
    await loadBakus();
    fail(new Error("Old computer went away"));
    await pending;
    expect(getBakus()).toMatchObject({ bakus: [{ id: "baku_2" }], loadError: null });
  });

  it("only releases a Baku's mouse on the computer where it was taken", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const { leaveMouse, loadBakus, takeMouse } = await import("./bakus.ts");
    const hold = vi.fn(() => ({ ok: true }));
    daemon.answers["bakus.hold"] = hold;
    daemon.answers["bakus.list"] = () => ({ bakus: [], states: [{ bakuId: "baku_1", holder: "user" }], browser: null });
    await loadBakus();
    await takeMouse("baku_1");
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    leaveMouse("baku_1");
    expect(hold).toHaveBeenCalledTimes(1);
    await takeMouse("baku_1");
    leaveMouse("baku_1");
    expect(hold).toHaveBeenLastCalledWith({ bakuId: "baku_1", holder: "baku" });
  });

  it("uses the new computer's approval defaults and checks its project folder again", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.startNewThread();
    await store.setMode("full-access");
    store.setWorkspace("worktree");
    daemon.answers["projects.git"] = () => ({ isRepo: true });
    await store.checkProjectGit("prj_1");
    expect(store.getState().projectGit.prj_1).toBe(true);
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    expect(store.getState().draft).toMatchObject({ mode: "approval-required", workspace: "root" });
    daemon.answers["projects.git"] = () => ({ isRepo: false });
    await store.checkProjectGit("prj_1");
    expect(store.getState().projectGit.prj_1).toBe(false);
  });

  it("stops a batch when the user changes computers between deletions", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (result: unknown) => void;
    const remove = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    daemon.answers["threads.delete"] = remove;
    const old = store.deleteThreads(["first", "second"]);
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    daemon.answers["threads.delete"] = vi.fn(() => ({}));
    finish({});
    await expect(old).rejects.toThrow();
    expect(daemon.answers["threads.delete"]).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("does not restore the old computer's project state after a slow rename", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (result: unknown) => void;
    daemon.answers["projects.update"] = () => new Promise((resolve) => (finish = resolve));
    const old = store.renameProject("prj_1", "Other folder");
    const change = store.connectTo(remote);
    daemon.open!();
    await change;
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    finish({ id: "prj_1", name: "Other folder" });
    await expect(old).rejects.toThrow();
    expect(store.getState().projects[0]?.name).toBe("Yume");
  });

  it("keeps the original connection when a cancelled switch answers late", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const original = store.getState().target;
    store.openConnect();
    const switching = store.connectTo(remote, true);
    store.openConnect(false);
    daemon.open!();
    expect(await switching).toBeTruthy();
    expect(store.getState()).toMatchObject({ boot: "ready", target: original, connectOpen: false });
  });

  it("does not let a background retry take over from a manual connection", async () => {
    const { store } = await startFresh();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.lose!(1000);
    await vi.waitFor(() => expect(store.getState().boot).toBe("no-daemon"));
    daemon.open = null;
    const retry = store.lookAgain();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    const old = daemon.open!;
    const switching = store.connectTo(remote, true);
    const accept = daemon.open!;
    const automatic = store.lookAgain();
    await Promise.resolve();
    expect(daemon.open).toBe(accept);
    accept();
    await switching;
    old();
    await Promise.all([retry, automatic]);
    expect(store.getState().target).toEqual(remote);
  });

  it("ignores an earlier startup failure after a successful retry", async () => {
    const { store } = await startFresh();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    const oldFailure = daemon.lose!;
    daemon.open = null;
    const retry = store.boot();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.open!();
    await retry;
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    oldFailure(1000);
    await Promise.resolve();
    expect(store.getState()).toMatchObject({ boot: "ready", connectError: null });
  });

  it("opens the app when it does at last", async () => {
    const { store } = await startFresh();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.lose!(1000);
    await vi.waitFor(() => expect(store.getState()).toMatchObject({ boot: "no-daemon", connectError: "Unreachable" }));
    daemon.open = null;
    const again = store.lookAgain();
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    expect(store.getState().boot).toBe("no-daemon");
    daemon.open!();
    await again;
    await vi.waitFor(() => expect(store.getState()).toMatchObject({ boot: "ready", connectError: null }));
  });

  it("is started again by the desktop app, once, and not under an update", async () => {
    daemon.desktop = true;
    const { connect } = await startFresh();
    await connect();
    const setUpdate = (globalThis as { __yumeSetUpdate?: (state: unknown) => void }).__yumeSetUpdate!;
    setUpdate({ kind: "installing", version: "1.0.0", phase: "install", progress: 1 });
    daemon.lose!(2000);
    setUpdate({ kind: "failed", version: "1.0.0", error: "No space left" });
    daemon.lose!(500);
    expect(daemon.sought).toBe(1);
    daemon.lose!(2000);
    daemon.lose!(4000);
    expect(daemon.sought).toBe(2);
    daemon.open!();
    daemon.lose!(2000);
    expect(daemon.sought).toBe(3);
  });
});

describe("Usage report", () => {
  const report = (period: string, turns = 1) => ({ period, unit: "day", starts: [0], agents: [{ providerId: "codex", turns }], models: [], pricesAsOf: "2026-12-19" });
  /** usage.report answers when the test says so, in any order. */
  const slowDaemon = () => {
    const answers: ((r: unknown) => void)[] = [];
    daemon.usageAnswer = () => new Promise((r) => answers.push(r));
    return answers;
  };

  it("tells a failed report from one still loading, and retries", async () => {
    const { store, connect } = await startFresh();
    await connect();
    // An older daemon does not know the method.
    daemon.usageAnswer = () => Promise.reject(new Error("Unknown method: usage.report"));
    await store.loadUsageReport("30d");
    expect(store.getState()).toMatchObject({ usageReport: null, usageReportError: "Unknown method: usage.report" });

    let answer!: (r: unknown) => void;
    daemon.usageAnswer = () => new Promise((r) => (answer = r));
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
    daemon.usageAnswer = async () => report("7d");
    await store.loadUsageReport("7d");
    daemon.usageAnswer = () => Promise.reject(new Error("Connection lost"));
    await store.loadUsageReport("7d");
    expect(store.getState()).toMatchObject({ usageReport: { period: "7d" }, usageReportError: "Connection lost" });
    // Another period: the 7 day report would be wrong there.
    await store.loadUsageReport("all");
    expect(store.getState()).toMatchObject({ usageReport: null, usageReportError: "Connection lost" });
  });

  it("keeps the previous report, with its own period, until the new one answers", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.usageAnswer = async () => report("7d");
    await store.loadUsageReport("7d");
    expect(store.getState().usageReport).toMatchObject({ period: "7d" });

    const answers = slowDaemon();
    const month = store.loadUsageReport("30d");
    // The screen fades it: its period is not the selected one.
    expect(store.getState()).toMatchObject({ usagePeriod: "30d", usageReport: { period: "7d" } });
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
    expect(store.getState().usageReport).toMatchObject({ period: "7d", agents: [{ turns: 2 }] });
  });
});

describe("Usage limits", () => {
  it("does not continue a stored usage read on a different computer", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (list: unknown[]) => void;
    daemon.answers["usage.list"] = () => new Promise<unknown[]>((resolve) => (finish = resolve));
    const old = store.loadUsage();
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    const busy = store.getState().usageBusy;
    const read = vi.fn(() => []);
    daemon.answers["usage.list"] = read;
    finish([{ providerId: "old" }]);
    await old;
    expect(read).not.toHaveBeenCalled();
    expect(busy).toEqual([]);
    expect(store.getState().usage).toBeNull();
  });

  it("drops late background limits and reports from a different computer", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (list: unknown[]) => void;
    let report!: (result: unknown) => void;
    daemon.answers["usage.list"] = () => new Promise<unknown[]>((resolve) => (finish = resolve));
    daemon.answers["usage.report"] = () => new Promise((resolve) => (report = resolve));
    const old = Promise.all([store.loadUsage({ silent: true }), store.loadUsageReport()]);
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    daemon.answers["usage.list"] = () => [{ providerId: "current" }];
    await store.loadUsage({ refresh: true });
    finish([{ providerId: "old" }]);
    report({ period: "30d", agents: [{ providerId: "old" }] });
    await old;
    expect(store.getState()).toMatchObject({ usage: [{ providerId: "current" }], usageReport: null, usageReportError: null });
  });

  it("keeps a second check busy and drops an older background answer after a manual refresh", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const replies: ((list: unknown[]) => void)[] = [];
    daemon.answers["usage.list"] = () => new Promise<unknown[]>((resolve) => replies.push(resolve));
    const background = store.loadUsage({ silent: true });
    const first = store.loadUsage({ refresh: true, providerId: "codex" });
    const second = store.loadUsage({ refresh: true, providerId: "codex" });
    replies[1]!([{ providerId: "codex", status: "pending" }]);
    await first;
    expect(store.getState().usageBusy).toEqual(["codex"]);
    replies[2]!([{ providerId: "codex", status: "ok" }]);
    await second;
    replies[0]!([{ providerId: "codex", status: "pending" }]);
    await background;
    expect(store.getState()).toMatchObject({ usage: [{ status: "ok" }], usageBusy: [] });
  });

  it("shows what the daemon stored while the agents are asked", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let answer!: (list: unknown) => void;
    daemon.answers["usage.list"] = ({ stored }) => (stored ? [{ providerId: "codex", status: "pending" }] : new Promise((r) => (answer = r)));
    store.openScreen("usage");
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(store.getState()).toMatchObject({ usage: [{ status: "pending" }], usageBusy: ["all"] });
    answer([{ providerId: "codex", status: "ok" }]);
    await vi.waitFor(() => expect(store.getState()).toMatchObject({ usage: [{ status: "ok" }], usageBusy: [] }));
  });

  it("keeps an agent busy until its own check answers, and says when it fails", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const answers: Record<string, (list: unknown) => void> = {};
    daemon.answers["usage.list"] = ({ providerId = "all" }) => new Promise((r) => (answers[providerId as string] = r));
    const all = store.loadUsage({ refresh: true });
    const check = store.loadUsage({ refresh: true, providerId: "claude-code" });
    answers["all"]!([]);
    await all;
    expect(store.getState().usageBusy).toEqual(["claude-code"]);
    answers["claude-code"]!([{ providerId: "claude-code", error: "Claude Code did not answer" }]);
    await expect(check).rejects.toThrow("Claude Code did not answer");
    expect(store.getState().usageBusy).toEqual([]);
  });
});

describe("Loading", () => {
  const thread = { id: "thr_1", projectId: "prj_1", title: "Latest", status: "idle", archivedAt: null, updatedAt: 1 };

  it.each(["projects.list", "threads.list", "compare.list", "providers.list", "mcp.list", "approvals.list", "settings.get"])(
    "subscribes again and refreshes the open thread when %s fails on reconnect",
    async (method) => {
      daemon.answers["threads.list"] = () => [thread];
      const { store, connect } = await startFresh();
      await connect();
      await vi.waitFor(() => expect(store.getState().messages[thread.id]).toEqual([]));
      const subscribe = vi.fn(() => ({ ok: true }));
      const messages = [{ id: "new", role: "user", parts: [{ kind: "text", text: "While away" }] }];
      const queue = [{ id: "queued", text: "Next", attachments: [] }];
      daemon.answers[method] = () => { throw new Error("Temporarily unavailable"); };
      daemon.answers["threads.subscribe"] = subscribe;
      daemon.answers["threads.messages"] = () => messages;
      daemon.answers["threads.queue"] = () => queue;
      daemon.lose!(500);
      daemon.open!();
      await vi.waitFor(() => expect(store.getState().messages[thread.id]).toBe(messages), { interval: 5 });
      expect(subscribe).toHaveBeenCalledExactlyOnceWith({ threadId: thread.id });
      expect(store.getState().activeThreadId).toBe(thread.id);
      expect(store.getState().queues[thread.id]).toBe(queue);
    },
  );

  it("recovers both contenders even when the comparison list is unavailable", async () => {
    const other = { ...thread, id: "thr_2" };
    const threadIds = [thread.id, other.id];
    daemon.answers["threads.list"] = () => [thread, other];
    daemon.answers["compare.list"] = () => [{ id: "cmp", projectId: thread.projectId, threadIds }];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().messages[other.id]).toEqual([]));
    daemon.answers["compare.list"] = () => { throw new Error("No comparisons"); };
    const subscribe = vi.fn(() => ({ ok: true }));
    daemon.answers["threads.subscribe"] = subscribe;
    daemon.answers["threads.messages"] = ({ threadId }) => [{ id: threadId }];
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().messages[other.id]?.[0]?.id).toBe(other.id));
    expect(store.getState().activeComparisonId).toBe("cmp");
    for (const threadId of threadIds) {
      expect(subscribe).toHaveBeenCalledWith({ threadId });
      expect(store.getState().messages[threadId]?.[0]?.id).toBe(threadId);
    }
  });

  it("discards the previous computer's lists and settings after switching", async () => {
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    daemon.answers["threads.list"] = () => wait.then(() => [thread]);
    daemon.answers["settings.get"] = () => wait.then(() => ({ bakus: true }));
    daemon.answers["providers.list"] = () => wait.then(() => [{ id: "old", availability: { state: "ready" } }]);
    daemon.answers["mcp.list"] = () => wait.then(() => [{ id: "old" }]);
    daemon.answers["compare.list"] = () => wait.then(() => [{ id: "old", threadIds: [] }]);
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers = {};
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState()).toMatchObject({ threads: [], activeThreadId: null, settings: null, providers: [], mcpServers: [], comparisons: [] });
  });

  it("does not apply an earlier load on a reconnected socket", async () => {
    let answer!: (rows: unknown[]) => void;
    daemon.answers["threads.list"] = () => new Promise((resolve) => (answer = resolve));
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers["threads.list"] = () => [{ ...thread, title: "Current" }];
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    answer([thread]);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().threads[0]?.title).toBe("Current");
  });

  it("waits for the initial thread list even when optional tools are unavailable", async () => {
    let answer!: (rows: unknown[]) => void;
    daemon.answers["threads.list"] = () => new Promise((resolve) => (answer = resolve));
    daemon.answers["mcp.list"] = () => Promise.reject(new Error("Unavailable"));
    const { store, connect } = await startFresh();
    await connect();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().boot).toBe("resolving");
    answer([thread]);
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe(thread.id));
  });

  it("keeps the result of a newer provider refresh", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let answer!: (rows: unknown[]) => void;
    daemon.answers["providers.list"] = () => new Promise((resolve) => (answer = resolve));
    const previous = store.refreshProviders();
    daemon.answers["providers.list"] = () => [{ id: "current", availability: { state: "ready" } }];
    await store.refreshProviders(true);
    answer([{ id: "old", availability: { state: "ready" } }]);
    await previous;
    expect(store.getState().providers[0]?.id).toBe("current");
    expect(store.getState().draft.providerId).toBe("current");
  });

  it("opens the latest thread without waiting for the agents to be detected", async () => {
    daemon.answers["threads.list"] = () => [thread];
    daemon.answers["providers.list"] = () => new Promise(() => {});
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe("thr_1"));
  });

  it("shows nothing of the app before it can open on that thread", async () => {
    daemon.answers["threads.list"] = () => [thread];
    let answer!: (settings: unknown) => void;
    daemon.answers["settings.get"] = () => new Promise((r) => (answer = r));
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().threads).toHaveLength(1));
    expect(store.getState()).toMatchObject({ boot: "resolving", activeThreadId: null });
    answer({ bakus: true });
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    expect(store.getState()).toMatchObject({ activeThreadId: "thr_1", settings: { bakus: true } });
  });

  it("opens all the same when a list cannot be read", async () => {
    daemon.answers["threads.list"] = () => Promise.reject(new Error("The database is locked"));
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
  });

  it("leaves the new thread screen alone on a reconnection", async () => {
    daemon.answers["threads.list"] = () => [thread];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe("thr_1"));
    store.startNewThread();
    const lists = vi.fn(() => [thread]);
    daemon.answers["threads.list"] = lists;
    daemon.open!();
    await vi.waitFor(() => expect(lists).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getState().activeThreadId).toBeNull();
  });

  it("closes a thread deleted while the connection was lost", async () => {
    daemon.answers["threads.list"] = () => [thread];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe("thr_1"));
    daemon.answers["threads.list"] = () => [];
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBeNull());
  });
});

it("clears a suggestion when switching agents, even before a thread update arrives", async () => {
  const thread = { id: "thr_1", projectId: "prj_1", providerId: "codex", title: "Login", status: "idle", archivedAt: null, updatedAt: 1 };
  daemon.answers["threads.list"] = () => [thread];
  daemon.answers["threads.update"] = () => ({ ...thread, providerId: "claude-code" });
  const { store, connect } = await startFresh();
  await connect();
  await vi.waitFor(() => expect(store.getState().activeThreadId).toBe(thread.id));
  daemon.emit!({ type: "reply.suggested", threadId: thread.id, messageId: "m", text: "Test it" });
  expect(store.getState().suggestions[thread.id]?.text).toBe("Test it");
  await store.setSelection({ providerId: "claude-code", model: "haiku" });
  expect(store.getState().suggestions[thread.id]).toBeUndefined();
});

describe("Threads that finish out of sight", () => {
  const thread = (id: string, status: Thread["status"] = "idle") => ({ id, projectId: "prj_1", title: id, status, archivedAt: null, updatedAt: 1 }) as Thread;
  const finish = (id: string) => daemon.emit!({ type: "thread.updated", thread: thread(id) });

  it("keeps pins and unread replies on their own computer across filtering, switches and a restart", async () => {
    const other = { ...home, token: "other-token" };
    const onA = () => [thread("open"), thread("shared"), thread("only-a")];
    const onB = () => [thread("open"), thread("shared", "running"), thread("only-b", "running")];
    daemon.answers["threads.list"] = onA;
    const legacy = ["shared", "only-a"];
    const { store, connect, data } = await startFresh({ "yume.pinned": legacy, "yume.unread": legacy });
    await connect();
    expect(store.getState()).toMatchObject({ pinnedThreads: legacy, unread: legacy });
    daemon.answers["threads.list"] = onB;
    await switchComputer(store, other);
    expect(store.getState()).toMatchObject({ pinnedThreads: [], unread: [] });
    store.togglePin("only-b");
    finish("shared");
    finish("only-b");
    await store.selectThread("shared");
    expect(store.getState()).toMatchObject({ pinnedThreads: ["only-b"], unread: ["only-b"] });
    daemon.answers["threads.list"] = onA;
    await switchComputer(store, home);
    expect(store.getState()).toMatchObject({ pinnedThreads: legacy, unread: legacy });
    store.togglePin("shared", false);
    await store.selectThread("only-a");
    expect(data.has("yume.pinned")).toBe(false);
    expect(data.has("yume.unread")).toBe(false);
    expect([...data.keys()].join()).not.toContain(other.token);
    daemon.open = null;
    const next = await startFresh(Object.fromEntries([...data].map(([key, value]) => [key, JSON.parse(value)])));
    await next.connect();
    expect(next.store.getState()).toMatchObject({ pinnedThreads: ["only-a"], unread: ["shared"] });
    daemon.answers["threads.list"] = onB;
    await switchComputer(next.store, other);
    expect(next.store.getState()).toMatchObject({ pinnedThreads: ["only-b"], unread: ["only-b"] });
  });

  it("remembers which threads are folded, each computer on its own, and across a restart", async () => {
    const sub = (id: string, parentThreadId: string) => ({ ...thread(id), parentThreadId });
    daemon.answers["threads.list"] = () => [thread("open"), thread("root"), sub("child", "root"), sub("deep", "child"), thread("other"), sub("leaf", "other")];
    const { store, connect, data } = await startFresh();
    await connect();
    expect(store.getState().foldedThreads).toEqual([]);
    store.toggleFold("root");
    store.toggleFold("other");
    store.toggleFold("other");
    store.toggleFold("other", true);
    store.toggleFold("other", true);
    expect(store.getState().foldedThreads).toEqual(["other", "root"]);
    await switchComputer(store, { ...home, token: "other-token" });
    expect(store.getState().foldedThreads).toEqual([]);
    daemon.open = null;
    const next = await startFresh(Object.fromEntries([...data].map(([key, value]) => [key, JSON.parse(value)])));
    await next.connect();
    expect(next.store.getState().foldedThreads).toEqual(["other", "root"]);
  });

  it("unfolds the way to a sub-agent opened from elsewhere, and nothing else", async () => {
    const sub = (id: string, parentThreadId: string) => ({ ...thread(id), parentThreadId });
    daemon.answers["threads.list"] = () => [thread("open"), thread("root"), sub("child", "root"), sub("deep", "child"), thread("other"), sub("leaf", "other")];
    const { store, connect } = await startFresh();
    await connect();
    for (const id of ["root", "child", "other"]) store.toggleFold(id);
    await store.selectThread("root");
    expect(store.getState().foldedThreads).toEqual(["other", "child", "root"]);
    await store.selectThread("deep");
    expect(store.getState().foldedThreads).toEqual(["other"]);
  });

  it("keeps the saved folds while the list of threads is missing or partial", async () => {
    const sub = (id: string, parentThreadId: string) => ({ ...thread(id), parentThreadId });
    const all = [thread("open"), thread("root"), sub("child", "root"), thread("other"), sub("leaf", "other")];
    daemon.answers["threads.list"] = () => all;
    const { store, connect, data } = await startFresh();
    await connect();
    const saved = () => JSON.parse(data.get(`yume.folded.${homeId}`)!);
    store.toggleFold("root");
    store.toggleFold("other");
    await switchComputer(store, { ...home, token: "other-token" });

    // Back on the first computer, whose list has not arrived yet.
    let arrive!: (threads: unknown[]) => void;
    daemon.answers["threads.list"] = () => new Promise((resolve) => (arrive = resolve));
    const change = store.connectTo(home);
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().foldedThreads).toEqual(["other", "root"]));
    expect(store.getState().threads).toEqual([]);
    store.toggleFold("new");
    expect(store.getState().foldedThreads).toEqual(["new", "other", "root"]);
    expect(saved()).toEqual(["new", "other", "root"]);
    store.toggleFold("new");

    // A list that lacks a folded thread: opening a sub-agent unfolds its own parents only.
    await vi.waitFor(() => expect(arrive).toBeDefined());
    arrive(all.filter((t) => t.id !== "root" && t.id !== "child"));
    expect(await change).toBeNull();
    await vi.waitFor(() => expect(store.getState().threads).toHaveLength(3));
    await store.selectThread("leaf");
    expect(store.getState().foldedThreads).toEqual(["root"]);
    expect(saved()).toEqual(["root"]);
  });

  it("forgets the folds of a deleted thread and of a deleted project", async () => {
    daemon.answers["threads.list"] = () => [thread("open"), thread("root"), thread("other"), { ...thread("away"), projectId: "prj_2" }];
    const { store, connect, data } = await startFresh();
    await connect();
    store.toggleFold("root");
    store.toggleFold("other");
    store.toggleFold("away");
    daemon.emit!({ type: "thread.deleted", threadId: "root", projectId: "prj_1" });
    daemon.emit!({ type: "project.deleted", projectId: "prj_2" });
    expect(store.getState().foldedThreads).toEqual(["other"]);
    expect(JSON.parse(data.get(`yume.folded.${homeId}`)!)).toEqual(["other"]);
  });

  it("keeps old pins and unread replies with an offline startup address", async () => {
    const { store } = await startFresh({ "yume.pinned": ["same", 42], "yume.unread": ["same", null] });
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.lose!(1000);
    await vi.waitFor(() => expect(store.getState().boot).toBe("no-daemon"));
    await switchComputer(store, { ...home, url: "wss://another.example/ws" });
    expect(store.getState()).toMatchObject({ pinnedThreads: [], unread: [] });
    await switchComputer(store, home);
    expect(store.getState()).toMatchObject({ pinnedThreads: ["same"], unread: ["same"] });
  });

  it("preserves newer pins while migrating unread replies independently", async () => {
    const { store, connect } = await startFresh({
      "yume.pinned": ["old"], "yume.unread": ["old"],
      [`yume.pinned.${homeId}`]: ["new"],
    });
    await connect();
    expect(store.getState()).toMatchObject({ pinnedThreads: ["new"], unread: ["old"] });
    expect(store.readJson("yume.pinned.unassigned", [])).toEqual(["old"]);
  });

  it("keeps this window's pins and unread replies separate when storage is full", async () => {
    daemon.answers["threads.list"] = () => [thread("open"), thread("same", "running")];
    const { store, connect } = await startFresh();
    await connect();
    const full = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Full"); });
    onTestFinished(() => full.mockRestore());
    store.togglePin("same");
    finish("same");
    await switchComputer(store, { ...home, token: "other" });
    expect(store.getState()).toMatchObject({ pinnedThreads: [], unread: [] });
    await switchComputer(store, home);
    expect(store.getState()).toMatchObject({ pinnedThreads: ["same"], unread: ["same"] });
  });

  async function started(comparisons: unknown[] = []) {
    daemon.answers["threads.list"] = () => [thread("open", "running"), thread("a", "running"), thread("b", "running")];
    daemon.answers["compare.list"] = () => comparisons;
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId ?? store.getState().activeComparisonId).toBeTruthy());
    return { store, unread: () => store.getState().unread };
  }

  it("stay marked until they are opened", async () => {
    const { store, unread } = await started();
    finish("open");
    finish("a");
    finish("b");
    expect(unread()).toEqual(["a", "b"]);
    await store.selectThread("a");
    expect(unread()).toEqual(["b"]);
    expect(store.readJson(`yume.unread.${homeId}`, null)).toEqual(["b"]);
  });

  it("are marked too when the connection was lost meanwhile", async () => {
    const { unread } = await started();
    daemon.answers["threads.list"] = () => [thread("open"), thread("a"), thread("b", "running")];
    daemon.open!();
    await vi.waitFor(() => expect(unread()).toEqual(["a"]));
  });

  it("are not marked in the comparison on screen", async () => {
    const { store, unread } = await started([{ id: "cmp_1", projectId: "prj_1", title: "Compared", threadIds: ["open", "a"] }]);
    expect(store.getState().activeComparisonId).toBe("cmp_1");
    finish("a");
    finish("b");
    expect(unread()).toEqual(["b"]);
  });
});

describe("Opening a running thread", () => {
  it("waits for the missing parts on reconnect before applying more of the reply", async () => {
    const threadId = "thr_1";
    const messageId = "msg_1";
    const reply = { id: messageId, threadId, turnId: "trn_1", role: "assistant", state: "streaming", parts: [], createdAt: 0, updatedAt: 0 } satisfies Message;
    daemon.answers["threads.list"] = () => [{ id: threadId, projectId: "prj_1", status: "running" }];
    daemon.answers["threads.messages"] = () => [reply];
    const { store, connect } = await startFresh();
    await connect();
    const parts = () => store.getState().messages[threadId]![0]!.parts;
    await vi.waitFor(() => expect(parts()).toEqual([]));

    daemon.lose!(500);
    let resume!: (messages: Message[]) => void;
    daemon.answers["threads.messages"] = () => new Promise<Message[]>((resolve) => (resume = resolve));
    daemon.open!();
    await vi.waitFor(() => expect(resume).toBeDefined());

    // Part zero arrived while offline. Both of these updates precede the history response.
    const step = { kind: "reasoning", text: "Checking" } as const;
    daemon.emit!({ type: "message.part", threadId, messageId, partIndex: 1, part: step });
    const delta = (text: string) => daemon.emit!({ type: "message.delta", threadId, messageId, partIndex: 2, kind: "text", text });
    delta("All");
    expect(() => groupParts(parts(), true)).not.toThrow();
    expect(parts()).toEqual([]);

    const history: Message["parts"] = [{ kind: "text", text: "Starting" }, step, { kind: "text", text: "All" }];
    resume([{ ...reply, parts: history }]);
    await vi.waitFor(() => expect(parts()).toEqual(history));
    delta(" done");
    daemon.emit!({ type: "message.completed", threadId, messageId, state: "complete" });
    expect(parts()).toEqual([history[0], step, { kind: "text", text: "All done" }]);
  });

  it("keeps what is streamed between two answers of the daemon", async () => {
    const thread = { id: "thr_1", projectId: "prj_1", title: "Long reply", status: "running", archivedAt: null, updatedAt: 1 } as Thread;
    const reply = { id: "msg_1", threadId: "thr_1", turnId: "trn_1", role: "assistant", state: "streaming", parts: [{ kind: "text", text: "Once" }], createdAt: 0, updatedAt: 0 };
    let queue!: (q: unknown[]) => void;
    daemon.answers["threads.messages"] = () => [reply];
    daemon.answers["threads.queue"] = () => new Promise((r) => (queue = r));
    const { store, connect } = await startFresh();
    await connect();
    daemon.emit!({ type: "thread.updated", thread });
    const opened = store.selectThread("thr_1");
    await vi.waitFor(() => expect(store.getState().messages.thr_1).toHaveLength(1));
    daemon.emit!({ type: "message.delta", threadId: "thr_1", messageId: "msg_1", partIndex: 0, kind: "text", text: " upon" });
    queue([]);
    await opened;
    expect(store.getState().messages.thr_1![0]!.parts).toEqual([{ kind: "text", text: "Once upon" }]);
  });
});

describe("A very long reply", () => {
  const delta = (text: string) => daemon.emit!({ type: "message.delta", threadId: "thr_1", messageId: "msg_1", partIndex: 0, kind: "text", text });

  it("gets its words together, and all of them before it ends or is read again", async () => {
    const thread = { id: "thr_1", projectId: "prj_1", title: "All night", status: "running", archivedAt: null, updatedAt: 1 } as Thread;
    const steps = Array.from({ length: 4000 }, () => ({ kind: "reasoning", text: "Hm." }));
    const reply = (text: string) => ({ id: "msg_1", threadId: "thr_1", turnId: "trn_1", role: "assistant", state: "streaming", parts: [{ kind: "text", text }, ...steps], createdAt: 0, updatedAt: 0 });
    daemon.answers["threads.messages"] = () => [reply("One")];
    const { store, connect } = await startFresh();
    await connect();
    daemon.emit!({ type: "thread.updated", thread });
    await store.selectThread("thr_1");
    const text = () => (store.getState().messages.thr_1![0]!.parts[0] as { text: string }).text;

    delta(" two");
    delta(" three");
    delta(" four");
    expect(text()).toBe("One two");
    await vi.waitFor(() => expect(text()).toBe("One two three four"));
    delta(" five");
    daemon.emit!({ type: "message.completed", threadId: "thr_1", messageId: "msg_1", state: "complete" });
    expect(text()).toBe("One two three four five");

    delta(" six");
    delta(" seven");
    daemon.answers["threads.messages"] = () => [reply("One to seven")];
    await store.selectThread("thr_1");
    await new Promise((r) => setTimeout(r, 250));
    expect(text()).toBe("One to seven");
  });
});

describe("Opening a thread whose last turn failed", () => {
  it("asks why when it was not there to hear it", async () => {
    daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", title: "Failed", status: "error", archivedAt: null, updatedAt: 1 }];
    daemon.answers["threads.failure"] = () => ({ error: "Not logged in" });
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().turnErrors.thr_1).toBe("Not logged in"));
  });

  it("does not keep the reason of a turn before the connection was lost", async () => {
    const thread = { id: "thr_1", projectId: "prj_1", title: "Failed", status: "error", archivedAt: null, updatedAt: 1 };
    daemon.answers["threads.list"] = () => [thread];
    daemon.answers["threads.failure"] = () => ({ error: "Not logged in" });
    const { store, connect } = await startFresh();
    await connect();
    const reason = () => store.getState().turnErrors.thr_1;
    await vi.waitFor(() => expect(reason()).toBe("Not logged in"));

    daemon.answers["threads.failure"] = () => ({ error: "Usage limit reached" });
    daemon.open!();
    await vi.waitFor(() => expect(reason()).toBe("Usage limit reached"));
    daemon.answers["threads.list"] = () => [{ ...thread, status: "idle" }];
    daemon.open!();
    await vi.waitFor(() => expect(reason()).toBeUndefined());
  });
});

describe("First send of a new thread", () => {
  const made = { id: "thr_new", projectId: "prj_1", title: "New thread", status: "idle", archivedAt: null, updatedAt: 2 };
  const other = { ...made, id: "thr_other", updatedAt: 1 };

  /** On the new thread screen, a message typed, and a daemon that makes the thread when the test says so. */
  async function typed(threads: unknown[] = []) {
    daemon.answers["threads.list"] = () => threads;
    const { store, connect } = await startFresh();
    await connect();
    store.selectProject("prj_1");
    store.setComposerDraft(store.NEW_DRAFT, { text: "Fix the build" });
    let create!: () => void;
    daemon.answers["threads.create"] = () => new Promise((r) => (create = () => r(made)));
    return { store, create: () => vi.waitFor(() => create()) };
  }

  it("shows the thread it makes", async () => {
    const { store, create } = await typed();
    const sent = store.sendDraft(store.NEW_DRAFT);
    expect(store.getState().sending[store.NEW_DRAFT]).toBe("starting");
    await create();
    await sent;
    expect(store.getState().activeThreadId).toBe("thr_new");
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
    expect(store.getState().sending[store.NEW_DRAFT]).toBeUndefined();
  });

  it("limits subscriptions when starting many threads in a row", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let id = 0;
    daemon.answers["threads.create"] = () => ({ ...made, id: "thr_" + ++id });
    const release = vi.fn(() => ({}));
    daemon.answers["threads.unsubscribe"] = release;
    for (let i = 0; i < 20; i++) {
      store.selectProject("prj_1");
      store.setComposerDraft(store.NEW_DRAFT, { text: "Next" });
      await store.sendDraft(store.NEW_DRAFT);
    }
    expect(store.getState().activeThreadId).toBe("thr_20");
    expect(Object.keys(store.getState().messages)).toHaveLength(16);
    expect(release).toHaveBeenCalledTimes(4);
    expect(release).toHaveBeenCalledWith({ threadId: "thr_1" });
  });

  it("keeps the message local if the computer changes while a worktree is being made", async () => {
    const { store, create } = await typed();
    store.setWorkspace("worktree");
    daemon.answers["threads.send"] = vi.fn(() => ({ status: "started" }));
    const sent = store.sendDraft(store.NEW_DRAFT);
    await new Promise((r) => setTimeout(r, 0));
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
    await create();
    await sent;
    expect(daemon.answers["threads.send"]).not.toHaveBeenCalled();
    expect(store.getState().activeThreadId).toBeNull();
    expect(store.getState().threads).toEqual([]);
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
    expect(store.getState().sendErrors[store.NEW_DRAFT]).toBeUndefined();
    await switchComputer(store, home);
    expect(store.getState().drafts[store.NEW_DRAFT]?.text).toBe("Fix the build");
    expect(store.getState().sendErrors[store.NEW_DRAFT]).toBeTruthy();
  });

  it("does not create a thread on another computer while waiting for an agent", async () => {
    let finish!: (result: unknown) => void;
    daemon.answers["providers.list"] = () => new Promise((resolve) => (finish = resolve));
    daemon.answers["threads.create"] = vi.fn(() => made);
    const { store, connect } = await startFresh();
    await connect();
    store.selectProject("prj_1");
    store.setComposerDraft(store.NEW_DRAFT, { text: "Still here" });
    const sent = store.sendDraft(store.NEW_DRAFT);
    daemon.answers["providers.list"] = () => [];
    const change = store.connectTo({ url: "wss://other.example/ws", token: "other" });
    daemon.open!();
    await change;
    finish([]);
    await sent;
    expect(daemon.answers["threads.create"]).not.toHaveBeenCalled();
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
    await switchComputer(store, home);
    expect(store.getState().drafts[store.NEW_DRAFT]?.text).toBe("Still here");
  });

  it("stays on the thread opened while it was being made", async () => {
    const { store, create } = await typed([other]);
    const sent = store.sendDraft(store.NEW_DRAFT);
    await store.selectThread("thr_other");
    await create();
    await sent;
    expect(store.getState().activeThreadId).toBe("thr_other");
  });

  it("gives a refused message back to its own thread, not to the one on screen", async () => {
    const { store, create } = await typed([other]);
    daemon.answers["threads.send"] = () => Promise.reject(new Error("Working folder not found"));
    const sent = store.sendDraft(store.NEW_DRAFT);
    await store.selectThread("thr_other");
    await create();
    await sent;
    const { drafts, sendErrors } = store.getState();
    expect(drafts).toMatchObject({ thr_new: { text: "Fix the build" } });
    expect(drafts.thr_other).toBeUndefined();
    expect(sendErrors).toMatchObject({ thr_new: "Working folder not found" });
  });

  it("keeps what was written meanwhile next to a refused message", async () => {
    const { store, create } = await typed();
    let refuse!: () => void;
    daemon.answers["threads.send"] = () => new Promise((_, r) => (refuse = () => r(new Error("Busy"))));
    const sent = store.sendDraft(store.NEW_DRAFT);
    await create();
    await vi.waitFor(() => expect(refuse).toBeDefined());
    store.setComposerDraft("thr_new", { text: "Then the tests" });
    refuse();
    await sent;
    expect(store.getState().drafts.thr_new!.text).toBe("Fix the build\n\nThen the tests");
  });

  it("sends what is to be designed once, and gives it back with a refused message", async () => {
    const { store, create } = await typed();
    const sends: unknown[] = [];
    daemon.answers["threads.send"] = ({ design }) => {
      sends.push(design);
      return { status: "started" };
    };
    store.setComposerDraft(store.NEW_DRAFT, { design: "poster" });
    const sent = store.sendDraft(store.NEW_DRAFT);
    await create();
    await sent;
    expect(sends).toEqual(["poster"]);
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();

    daemon.answers["threads.send"] = () => Promise.reject(new Error("Busy"));
    store.setComposerDraft("thr_new", { text: "Larger", design: "page" });
    await store.sendDraft("thr_new");
    expect(store.getState().drafts.thr_new).toMatchObject({ text: "Larger", design: "page" });
  });

  it("keeps a file that comes in while the message leaves", async () => {
    const { store, create } = await typed();
    const file = (name: string) => ({ name, mime: "text/plain", dataBase64: "", size: 0 });
    store.setComposerDraft(store.NEW_DRAFT, { files: [file("sent.txt")] });
    const sent = store.sendDraft(store.NEW_DRAFT);
    store.setComposerDraft(store.NEW_DRAFT, { files: [...store.getState().drafts[store.NEW_DRAFT]!.files, file("late.txt")] });
    await create();
    await sent;
    expect(store.getState().drafts[store.NEW_DRAFT]).toMatchObject({ text: "", files: [{ name: "late.txt" }] });
  });

  it("keeps what is quoted under the text while the message leaves", async () => {
    const { store, create } = await typed();
    const sent = store.sendDraft(store.NEW_DRAFT);
    store.setComposerDraft(store.NEW_DRAFT, { text: "Fix the build\n\nMomo:\n> 49 €\n\n" });
    await create();
    await sent;
    expect(store.getState().drafts[store.NEW_DRAFT]!.text).toBe("Momo:\n> 49 €\n\n");
  });

  it("waits for the agents, then goes to the one of the settings", async () => {
    let detect!: () => void;
    const codex = { id: "codex", label: "Codex", enabled: true, defaultModel: "gpt", models: [], availability: { state: "ready" } };
    daemon.answers["providers.list"] = () => new Promise((r) => (detect = () => r([codex])));
    const { store } = await typed();
    const asked = vi.fn((_: Record<string, unknown>) => made);
    daemon.answers["threads.create"] = asked;
    const sent = store.sendDraft(store.NEW_DRAFT);
    await Promise.resolve();
    expect(asked).not.toHaveBeenCalled();
    detect();
    await sent;
    expect(asked.mock.calls[0]![0]).toMatchObject({ providerId: "codex", model: "gpt" });
  });

  it("keeps the agent of the settings while it is checked, then takes another if it cannot run", async () => {
    const agent = (id: string, state: string) => ({ id, label: id, enabled: true, defaultModel: null, models: [], availability: { state } });
    const list = (vibe: string) => (daemon.answers["providers.list"] = () => [agent("claude-code", "ready"), agent("mistral-vibe", vibe)]);
    list("checking");
    daemon.answers["settings.get"] = () => ({ defaultProviderId: "mistral-vibe", defaultMode: "auto-accept-edits", defaultEffort: null });
    const { store, connect } = await startFresh();
    await connect();
    const picked = () => store.getState().draft.providerId;
    await vi.waitFor(() => expect(picked()).toBe("mistral-vibe"));
    list("auth-required");
    daemon.emit!({ type: "providers.changed" });
    await vi.waitFor(() => expect(picked()).toBe("claude-code"));
  });

  it("goes back to the first agent once it is known, unless the user picked one", async () => {
    const agent = (id: string, state = "ready") => ({ id, label: id, enabled: true, defaultModel: null, models: [], availability: { state } });
    for (const pick of [null, "codex"]) {
      daemon.answers["providers.list"] = () => [agent("claude-code", "checking"), agent("codex")];
      const { store, connect } = await startFresh();
      await connect();
      const picked = () => store.getState().draft.providerId;
      await vi.waitFor(() => expect(picked()).toBe("codex"));
      if (pick) await store.setSelection({ providerId: pick, model: "gpt" });
      daemon.answers["providers.list"] = () => [agent("claude-code"), agent("codex")];
      daemon.emit!({ type: "providers.changed" });
      await vi.waitFor(() => expect(store.getState().providers[0]!.availability.state).toBe("ready"));
      expect(store.getState().draft).toMatchObject(pick ? { providerId: "codex", model: "gpt" } : { providerId: "claude-code", model: null });
    }
  });

  it("goes out once, even asked twice", async () => {
    const { store, create } = await typed();
    const asked = vi.fn(daemon.answers["threads.create"]);
    daemon.answers["threads.create"] = asked;
    const sent = store.sendDraft(store.NEW_DRAFT);
    await store.sendDraft(store.NEW_DRAFT);
    await create();
    await sent;
    expect(asked).toHaveBeenCalledOnce();
  });

  it("is not left to send again when only its answer was lost with the connection", async () => {
    daemon.sendReceipts = true;
    daemon.answers["threads.receipt"] = vi.fn().mockReturnValueOnce({ status: "started", turnId: "turn_1", messageId: "msg_2" }).mockReturnValueOnce(null);
    daemon.answers["threads.list"] = () => [other];
    const { store, connect } = await startFresh();
    await connect();
    const said = (id: string) => ({ id, threadId: "thr_other", role: "user", parts: [{ kind: "text", text: "Go on" }] });
    const sendAndDrop = async (after: unknown[]) => {
      daemon.answers["threads.send"] = async () => {
        daemon.lose!(500);
        throw new Error("Connection closed.");
      };
      store.setComposerDraft("thr_other", { text: "Go on" });
      await store.sendDraft("thr_other");
      expect(store.getState().sendErrors.thr_other).toBe("Connection closed.");
      daemon.answers["threads.messages"] = () => after;
      daemon.open!();
      await vi.waitFor(() => expect(store.getState().messages.thr_other).toEqual(after));
    };
    await sendAndDrop([said("msg_1")]);
    expect(store.getState().drafts.thr_other).toBeUndefined();
    expect(store.getState().sendErrors.thr_other).toBeUndefined();
    // Said again, and this time it never went out.
    await sendAndDrop([said("msg_1")]);
    expect(store.getState().drafts.thr_other!.text).toBe("Go on");
  });
});

describe("Drafts on different computers", () => {
  const a = home;
  const b = { ...a, token: "another-computer-token" };
  const id = "thr_t3_same";
  const file = { name: "private.png", mime: "image/png", dataBase64: "QQ==", size: 1, previewUrl: "blob:private" };
  const draft = { text: "  On A\n", files: [file], design: "poster" as const };

  it.each([b, { ...a, url: "wss://other.example/ws" }])("isolates drafts and deletion after a switch to $url", async (other) => {
    const { store, connect } = await startFresh();
    await connect();
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    onTestFinished(() => revoke.mockRestore());
    const send = vi.fn(() => ({ status: "started" }));
    daemon.answers["threads.send"] = send;
    for (const key of [id, store.NEW_DRAFT, "cmp_1"]) store.setComposerDraft(key, draft);
    await switchComputer(store, other);
    expect(store.getState().drafts).toEqual({});
    await store.sendDraft(id);
    expect(send).not.toHaveBeenCalled();
    store.setComposerDraft(id, { text: "On B" });
    daemon.emit!({ type: "thread.deleted", threadId: id, projectId: "prj_1" });
    store.setComposerDraft(store.NEW_DRAFT, { text: "New on B" });
    await switchComputer(store, a);
    for (const key of [id, store.NEW_DRAFT, "cmp_1"]) expect(store.getState().drafts[key]).toEqual(draft);
    expect(store.getState().drafts[id]?.files[0]).toBe(file);
    expect(revoke).not.toHaveBeenCalled();
    await switchComputer(store, other);
    expect(store.getState().drafts[id]).toBeUndefined();
    expect(store.getState().drafts[store.NEW_DRAFT]?.text).toBe("New on B");
  });

  it("flushes edits before switching and restores only each computer's own text after a reload", async () => {
    const { store, connect, data } = await startFresh({ "yume.drafts": { [id]: "Before upgrade" } });
    await connect();
    expect(store.getState().drafts[id]?.text).toBe("Before upgrade");
    store.setComposerDraft(id, draft);
    await switchComputer(store, b);
    store.setComposerDraft(id, { text: "On B" });
    store.flushDrafts();
    const saved = Object.fromEntries([...data].map(([key, value]) => [key, JSON.parse(value)]));
    for (const secret of [file.previewUrl, file.name, file.dataBase64, a.url, b.token]) expect(JSON.stringify(saved)).not.toContain(secret);
    daemon.open = null;
    const next = await startFresh(saved);
    await next.connect();
    expect(next.store.getState().drafts[id]).toEqual({ text: draft.text, files: [] });
    await switchComputer(next.store, b);
    expect(next.store.getState().drafts[id]).toEqual({ text: "On B", files: [] });
  });

  it("does not give a different computer the old drafts when startup authentication fails", async () => {
    const { store } = await startFresh({ "yume.drafts": { [id]: "Before upgrade" } });
    await vi.waitFor(() => expect(daemon.open).not.toBeNull());
    daemon.lose!(1000);
    await vi.waitFor(() => expect(store.getState().boot).toBe("no-daemon"));
    await switchComputer(store, b);
    expect(store.getState().drafts[id]).toBeUndefined();
    await switchComputer(store, a);
    expect(store.getState().drafts[id]?.text).toBe("Before upgrade");
  });

  it("preserves an ambiguous old draft without replacing a newer one", async () => {
    const { store, connect } = await startFresh({ "yume.drafts": { [id]: "Old" }, [homeDrafts]: { [id]: "Newer" } });
    await connect();
    expect(store.getState().drafts[id]?.text).toBe("Newer");
    expect(store.readJson("yume.drafts.unassigned", {})).toEqual({ [id]: "Old" });
    await switchComputer(store, b);
    expect(store.getState().drafts[id]).toBeUndefined();
  });

  it("keeps a late acknowledgement on the original computer even after switching back", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.setComposerDraft(id, draft);
    let acknowledge!: () => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => (acknowledge = () => resolve({ status: "started" })));
    const pending = store.sendDraft(id);
    await switchComputer(store, b);
    store.setComposerDraft(id, { text: draft.text });
    await switchComputer(store, a);
    expect(store.getState().sending[id]).toBe("sending");
    acknowledge();
    await pending;
    expect(store.getState().drafts[id]).toBeUndefined();
    expect(store.getState().sendErrors[id]).toBeUndefined();
    expect(store.getState().sentTo).toBeNull();
    await switchComputer(store, b);
    expect(store.getState().drafts[id]?.text).toBe(draft.text);
  });

  it("returns a failed first send to the new thread on the original computer", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.selectProject("prj_1");
    store.setComposerDraft(store.NEW_DRAFT, draft);
    daemon.answers["threads.create"] = () => ({ id, projectId: "prj_1", status: "idle" });
    let fail!: (e: Error) => void;
    daemon.answers["threads.send"] = () => new Promise((_, reject) => (fail = reject));
    const pending = store.sendDraft(store.NEW_DRAFT);
    await vi.waitFor(() => expect(fail).toBeDefined());
    await switchComputer(store, b);
    store.setComposerDraft(store.NEW_DRAFT, { text: draft.text });
    store.setComposerDraft(id, { text: "On B" });
    fail(new Error("Cannot send on A"));
    await pending;
    expect(store.getState().drafts[store.NEW_DRAFT]?.text).toBe(draft.text);
    expect(store.getState().drafts[id]?.text).toBe("On B");
    expect(store.getState().sendErrors[id]).toBeUndefined();
    expect(store.readJson(homeDrafts, {})).toEqual({ [id]: draft.text });
    await switchComputer(store, a);
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
    expect(store.getState().drafts[id]).toEqual(draft);
    expect(store.getState().sendErrors[id]).toBe("Cannot send on A");
  });

  it("puts a missed comparison follow-up on the original computer", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const { sendToAll } = await import("./compare.ts");
    let fail!: (e: Error) => void;
    daemon.answers["threads.send"] = ({ threadId }) => threadId === id
      ? new Promise((_, reject) => (fail = reject))
      : { status: "started" };
    store.setComposerDraft("cmp_1", draft);
    const pending = store.sendDraft("cmp_1", "auto", (message, delivery) => sendToAll(["other", id], message, delivery));
    await switchComputer(store, b);
    store.setComposerDraft(id, { text: "On B" });
    fail(new Error("A refused"));
    await pending;
    expect(store.getState().drafts[id]?.text).toBe("On B");
    expect(store.getState().notice).toBeNull();
    await switchComputer(store, a);
    expect(store.getState().drafts.cmp_1).toBeUndefined();
    expect(store.getState().drafts[id]).toMatchObject({ text: draft.text.trim(), files: [{ name: file.name }] });
  });

  it("keeps a late recovered queue item and its files with the original computer", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let recover!: () => void;
    daemon.answers["threads.dequeue"] = () => new Promise((resolve) => (recover = () => resolve({ ok: true, attachments: [file] })));
    const editing = store.editQueued(id, { id: "q", threadId: id, text: "On A", turnId: "turn", attachments: [], createdAt: 0 });
    await switchComputer(store, b);
    store.setComposerDraft(id, { text: "On B" });
    let accept!: () => void;
    const sent = store.sendDraft(id, "auto", () => new Promise<void>((resolve) => (accept = resolve)));
    recover();
    await editing;
    expect(store.getState().sending[id]).toBe("sending");
    expect(store.getState().drafts[id]).toEqual({ text: "On B", files: [] });
    accept();
    await sent;
    await switchComputer(store, a);
    expect(store.getState().sending[id]).toBeUndefined();
    expect(store.getState().drafts[id]).toMatchObject({ text: "On A", files: [{ name: file.name }] });
  });

  it.each(["accept", "reject"])("keeps a late %s away from a simultaneous send of identical text", async (outcome) => {
    const { store, connect } = await startFresh();
    await connect();
    store.setComposerDraft(id, draft);
    let finish!: () => void;
    const first = store.sendDraft(id, "auto", () => new Promise<void>((resolve, reject) => {
      finish = () => outcome === "accept" ? resolve() : reject(new Error("A refused"));
    }));
    await switchComputer(store, b);
    expect(store.getState().sending[id]).toBeUndefined();
    store.setComposerDraft(id, { text: draft.text });
    let accept!: () => void;
    const second = store.sendDraft(id, "auto", () => new Promise<void>((resolve) => (accept = resolve)));
    finish();
    await first;
    expect(store.getState().sending[id]).toBe("sending");
    expect(store.getState().sendErrors[id]).toBeUndefined();
    expect(store.getState().drafts[id]).toEqual({ text: draft.text, files: [] });
    accept();
    await second;
    await switchComputer(store, a);
    expect(store.getState().sending[id]).toBeUndefined();
    expect(store.getState().drafts[id]).toEqual(outcome === "accept" ? undefined : draft);
    expect(store.getState().sendErrors[id]).toBe(outcome === "accept" ? undefined : "A refused");
  });

  it("checks a lost acknowledgement against its own history even when both computers have an identical message", async () => {
    daemon.answers["threads.list"] = () => [{ id, projectId: "prj_1", status: "idle" }];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().messages[id]).toBeDefined());
    daemon.answers["threads.send"] = () => {
      daemon.lose!(500);
      throw new Error("Lost on A");
    };
    store.setComposerDraft(id, { text: "Same" });
    await store.sendDraft(id);
    const messages = [{ id: "msg_1", threadId: id, role: "user", parts: [{ kind: "text", text: "Same" }] }];
    daemon.answers["threads.messages"] = () => messages;
    await switchComputer(store, b);
    await vi.waitFor(() => expect(store.getState().messages[id]).toBe(messages));
    store.setComposerDraft(id, { text: "Same" });
    daemon.answers["threads.messages"] = () => [];
    await switchComputer(store, a);
    await vi.waitFor(() => expect(store.getState().messages[id]).toEqual([]));
    expect(store.getState().sendErrors[id]).toBe("Lost on A");
    expect(store.getState().drafts[id]?.text).toBe("Same");
  });
});

describe("Drafts", () => {
  it("can start with null preferences and recovers only valid draft text", async () => {
    const { store, connect } = await startFresh({ "yume.panels": null, "yume.drafts": { thr_1: null, thr_2: 42, thr_3: "Keep me" } });
    await connect();
    expect(store.getState().panels).toEqual({ tools: false, terminal: false });
    expect(store.getState().drafts).toEqual({ thr_3: { text: "Keep me", files: [] } });
  });

  it.each([{ drafts: null }, { drafts: "wrong" }, { drafts: ["wrong"] }])("ignores an invalid draft list (%j)", async ({ drafts }) => {
    const { store, connect } = await startFresh({ "yume.drafts": drafts });
    await connect();
    expect(store.getState().drafts).toEqual({});
  });

  it("saves the last characters on hide and removes a confirmed draft before another reload", async () => {
    const { store, connect } = await startFresh();
    await connect();
    store.setComposerDraft("thr_1", { text: "Last characters" });
    store.flushDrafts();
    expect(store.readJson(homeDrafts, null)).toEqual({ thr_1: "Last characters" });
    daemon.answers["threads.send"] = () => ({ status: "queued" });
    await store.sendDraft("thr_1");
    expect(store.readJson(homeDrafts, null)).toEqual({});
  });

  it("keeps edits and deletions in other threads from a second tab", async () => {
    const { store, connect } = await startFresh({ "yume.drafts": { thr_1: "Earlier", thr_2: "Sent elsewhere" } });
    await connect();
    store.setComposerDraft("thr_3", { text: "My tab" });
    store.writeJson(homeDrafts, { thr_1: "Updated elsewhere", thr_4: "Other tab" });
    store.flushDrafts();
    expect(store.readJson(homeDrafts, null)).toEqual({ thr_1: "Updated elsewhere", thr_3: "My tab", thr_4: "Other tab" });
    daemon.emit!({ type: "thread.deleted", threadId: "thr_1", projectId: "prj_1" });
    store.flushDrafts();
    expect(store.readJson(homeDrafts, null)).toEqual({ thr_3: "My tab", thr_4: "Other tab" });
  });

  it("removes drafts and releases the previews of a forgotten project, including comparisons", async () => {
    daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", status: "idle", archivedAt: null }];
    daemon.answers["compare.list"] = () => [{ id: "cmp_1", projectId: "prj_1", threadIds: ["thr_1"] }];
    const { store, connect } = await startFresh({ "yume.drafts": { thr_1: "One", cmp_1: "Together", other: "Keep me" } });
    await connect();
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      store.setComposerDraft("cmp_1", { files: [{ name: "shot.png", mime: "image/png", dataBase64: "", size: 0, previewUrl: "blob:old" }] });
      daemon.emit!({ type: "project.deleted", projectId: "prj_1" });
      store.flushDrafts();
      expect(revoke).toHaveBeenCalledWith("blob:old");
      expect(store.readJson(homeDrafts, null)).toEqual({ other: "Keep me" });
      expect(store.getState().drafts.cmp_1).toBeUndefined();
    } finally {
      revoke.mockRestore();
    }
  });

  it("find their text again at the next start, without their files, until their thread is deleted", async () => {
    const { store, connect } = await startFresh({ "yume.drafts": { thr_1: "Half a thought" } });
    await connect();
    expect(store.getState().drafts.thr_1).toEqual({ text: "Half a thought", files: [] });
    store.setComposerDraft("thr_2", { text: "Look at this", files: [{ name: "a.png", mime: "image/png", dataBase64: "", size: 0 }] });
    daemon.emit!({ type: "thread.deleted", threadId: "thr_1", projectId: "prj_1" });
    await vi.waitFor(() => expect(store.readJson(homeDrafts, {})).toEqual({ thr_2: "Look at this" }));
  });
});

describe("Files arriving in a draft", () => {
  const file = (name: string) => new File(["A"], name, { type: "text/plain" });
  const reads: (() => void)[] = [];

  beforeEach(() => {
    reads.length = 0;
    vi.stubGlobal("FileReader", class {
      result = "data:text/plain;base64,QQ==";
      onload!: () => void;
      onerror!: () => void;
      onabort!: () => void;
      readAsDataURL(f: File) { reads.push(() => f.name === "bad" ? this.onerror() : this.onload()); }
      abort() { this.onabort(); }
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
  });

  it("keeps a second drop in order and blocks send and stash until the last read", async () => {
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().stash).not.toBeNull());
    const key = store.NEW_DRAFT;
    store.setComposerDraft(key, { text: "Wait" });
    const send = vi.fn();
    const files = Array.from({ length: 12 }, (_, i) => file(String(i)));
    const loaded = store.addDraftFiles(key, files.slice(0, 6));
    store.addDraftFiles(key, files.slice(6));
    await store.sendDraft(key, "auto", send);
    expect(send).not.toHaveBeenCalled();
    expect(store.stashDraft(key)).toBe("pending");
    for (let i = 0; i < 10; i++) {
      await vi.waitFor(() => expect(reads).toHaveLength(1), { interval: 1 });
      reads.shift()!();
    }
    await loaded;
    expect(reads).toHaveLength(0);
    expect(store.getState().drafts[key]?.files.map((f) => f.name)).toEqual(files.slice(0, 10).map((f) => f.name));
    expect(store.getState().fileReads[key]?.error).toContain("10");
    await store.sendDraft(key, "auto", send);
    expect(send).toHaveBeenCalledOnce();
    expect(store.getState().fileReads[key]).toBeUndefined();
  });

  it("skips oversized and unreadable files without losing their neighbors or editing another thread", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const large = Object.defineProperty(file("large"), "size", { value: 11 * 1024 * 1024 });
    const loaded = store.addDraftFiles("a", [large, file("bad"), file("good")]);
    store.set({ activeThreadId: "b" });
    reads.shift()!();
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    reads.shift()!();
    await loaded;
    expect(store.getState().drafts.a?.files).toEqual([{ name: "good", mime: "text/plain", size: 1, dataBase64: "QQ==" }]);
    expect(store.getState().fileReads.a?.error).toMatch(/large.*bad/);
    expect(store.getState().fileReads.b).toBeUndefined();
    expect(store.getState().drafts.b).toBeUndefined();
  });

  it("continues a same-computer read and isolates its completed files and errors across switches", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const loaded = store.addDraftFiles("a", [file("first"), file("bad"), file("last")]);
    await switchComputer(store, { ...home });
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(reads).toHaveLength(1), { interval: 1 });
      reads.shift()!();
    }
    await loaded;
    await switchComputer(store, { ...home, token: "other-token" });
    expect(store.getState().fileReads.a).toBeUndefined();
    expect(store.getState().drafts.a).toBeUndefined();
    await switchComputer(store, home);
    expect(store.getState().drafts.a?.files.map((f) => f.name)).toEqual(["first", "last"]);
    expect(store.getState().fileReads.a?.error).toContain("bad");
  });

  it.each(["clear", "thread", "comparison", "project", "switch"])("stops a late file on %s", async (action) => {
    daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", status: "idle", archivedAt: null }];
    const { store, connect } = await startFresh();
    await connect();
    const key = action === "comparison" ? "cmp_1" : "thr_1";
    const loaded = store.addDraftFiles(key, [file("first"), file("second")]);
    if (action === "clear") store.discardDraft(key);
    if (action === "thread") daemon.emit!({ type: "thread.deleted", threadId: key, projectId: "prj_1" });
    if (action === "comparison") daemon.emit!({ type: "compare.deleted", comparisonId: key, leftThreadId: "thr_2" });
    if (action === "project") daemon.emit!({ type: "project.deleted", projectId: "prj_1" });
    if (action === "switch") {
      const switching = store.connectTo({ ...store.getState().target!, token: "other-token" });
      daemon.open!();
      await switching;
    }
    reads.shift()!();
    await loaded;
    expect(reads).toHaveLength(0);
    expect(store.getState().drafts[key]).toBeUndefined();
    expect(store.getState().fileReads[key]).toBeUndefined();
    if (action === "switch") {
      await switchComputer(store, home);
      expect(store.getState().drafts[key]).toBeUndefined();
      expect(store.getState().fileReads[key]).toBeUndefined();
    }
  });
});

describe("Stashed drafts", () => {
  const file = { name: "shot.png", mime: "image/png", dataBase64: "QQ==", size: 1, previewUrl: "blob:shot" };
  const draft = { text: "  Keep these spaces\n👋   \n", design: "poster" as const, files: [file] };
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
  });

  async function ready() {
    daemon.open = null;
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().stash).not.toBeNull());
    return store;
  }

  it("moves the exact draft between threads and releases its preview only when discarded", async () => {
    const store = await ready();
    const key = store.NEW_DRAFT;
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    onTestFinished(() => revoke.mockRestore());
    daemon.answers["threads.send"] = vi.fn();
    expect(store.stashDraft(key)).toBe("idle");
    store.setComposerDraft(key, draft);
    store.flushDrafts();
    expect(store.stashDraft(key)).toBe("moved");
    expect(store.getState().drafts[key]).toBeUndefined();
    expect(store.readJson(homeDrafts, null)).toEqual({});
    await store.selectThread("thr_1");
    expect(store.stashDraft(key)).toBe("idle");
    expect(store.stashDraft("thr_1")).toBe("moved");
    expect(store.getState().drafts.thr_1).toEqual(draft);
    expect(store.getState().drafts.thr_1?.files[0]).toBe(file);
    expect(store.readJson(homeDrafts, null)).toEqual({ thr_1: draft.text });
    expect(daemon.answers["threads.send"]).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
    daemon.emit!({ type: "thread.deleted", threadId: "thr_1", projectId: "prj_1" });
    expect(revoke).toHaveBeenCalledExactlyOnceWith(file.previewUrl);
  });

  it("keeps all ten when full and swaps a selection for the current draft", async () => {
    const store = await ready();
    const key = store.NEW_DRAFT;
    for (let n = 0; n < 10; n++) {
      store.setComposerDraft(key, { text: String(n) });
      store.stashDraft(key);
    }
    const items = store.getState().stash!.items;
    store.setComposerDraft(key, { design: "page" });
    expect(store.stashDraft(key)).toBe("full");
    expect(store.getState().stash!.items).toBe(items);
    expect(store.getState().drafts[key]?.design).toBe("page");
    expect(store.stashDraft(key, items[3])).toBe("moved");
    expect(store.getState().drafts[key]?.text).toBe("6");
    expect(store.stashDraft(key, items[3])).toBe("idle");
    expect(store.getState().stash!.items.map(({ draft }) => draft.text)).toEqual(["", "9", "8", "7", "5", "4", "3", "2", "1", "0"]);
    store.setComposerDraft(key, { text: "" });
    expect(store.stashDraft(key)).toBe("moved");
    expect(store.getState().drafts[key]?.design).toBe("page");
  });

  it("does not move the message waiting for a send to finish or replace it with a stashed one", async () => {
    const store = await ready();
    const key = store.NEW_DRAFT;
    store.setComposerDraft(key, draft);
    store.stashDraft(key);
    const item = store.getState().stash!.items[0]!;
    store.setComposerDraft(key, { text: "Sending this" });
    let accept!: () => void;
    const sent = store.sendDraft(key, "auto", () => new Promise<void>((resolve) => (accept = resolve)));
    expect(store.stashDraft(key)).toBe("pending");
    expect(store.stashDraft(key, item)).toBe("pending");
    expect(store.getState().drafts[key]?.text).toBe("Sending this");
    accept();
    await sent;
    expect(store.getState().drafts[key]).toBeUndefined();
    expect(store.getState().stash!.items).toEqual([item]);
  });

  it("keeps separate stacks even for two computers at the same address", async () => {
    const store = await ready();
    const key = store.NEW_DRAFT;
    const here = store.getState().target!;
    const change = async (target: typeof here) => {
      const switching = store.connectTo(target);
      daemon.open!();
      await switching;
      await vi.waitFor(() => expect(store.getState().stash).not.toBeNull());
    };
    store.setComposerDraft(key, draft);
    store.stashDraft(key);
    const item = store.getState().stash!.items[0]!;
    await change({ ...here, token: "other-token" });
    expect(store.getState().stash!.items).toEqual([]);
    expect(store.stashDraft(key, item)).toBe("idle");
    store.setComposerDraft(key, { text: "Elsewhere" });
    store.stashDraft(key);
    await change({ ...here, url: "wss://another.example/ws" });
    expect(store.getState().stash!.items).toEqual([]);
    await change(here);
    expect(store.getState().stash!.items[0]).toBe(item);
    expect(store.stashDraft(key)).toBe("moved");
    expect(store.getState().drafts[key]).toEqual(draft);
    expect(JSON.stringify([...storage])).not.toContain("other-token");
  });

  it("recovers only text and design after a reload and explicitly reports lost attachments", async () => {
    const store = await ready();
    const key = store.NEW_DRAFT;
    store.setComposerDraft(key, draft);
    store.stashDraft(key);
    store.setComposerDraft(key, { files: [{ ...file }] });
    store.stashDraft(key);
    expect(store.getState().stash!.items).toHaveLength(2);
    expect(JSON.stringify([...storage])).not.toMatch(/shot\.png|blob:|QQ==|127\.0\.0\.1/);
    const next = await ready();
    expect(next.getState().stash!.items).toHaveLength(1);
    expect(next.stashDraft(key)).toBe("reattach");
    expect(next.getState().drafts[key]).toEqual({ ...draft, files: [] });
    expect(storage.size).toBe(0);
  });

  it("ignores invalid entries and never accepts file previews from storage", async () => {
    const store = await ready();
    storage.set(store.getState().stash!.key, JSON.stringify([null, { text: 10 }, { text: "", design: "wrong" }, { text: "Keep", design: "wrong", files: [file] }]));
    const next = await ready();
    expect(next.getState().stash!.items.map((item) => item.draft)).toEqual([{ text: "Keep", files: [] }]);
  });

  it("still works in memory when the browser blocks storage", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    const store = await ready();
    const key = store.NEW_DRAFT;
    store.setComposerDraft(key, draft);
    expect(store.stashDraft(key)).toBe("moved");
    expect(store.stashDraft(key)).toBe("moved");
    expect(store.getState().drafts[key]).toEqual(draft);
  });
});

describe("Saving delivery information before a send", () => {
  const attachment = { name: "shot.png", mime: "image/png", dataBase64: "QQ==", size: 1 };
  const accepted = { status: "started", turnId: "turn_1", messageId: "msg_1" };

  it.each(["thread", "new", "comparison", "mention"])("keeps a %s draft and sends nothing when local storage is full", async (kind) => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const key = kind === "new" ? store.NEW_DRAFT : kind === "comparison" ? "cmp_1" : "thr_1";
    const holder = kind === "new" ? "thr_new" : key;
    daemon.answers["threads.create"] = () => ({ id: holder, projectId: "prj_1", status: "idle" });
    const send = vi.fn(() => accepted);
    daemon.answers["threads.send"] = send;
    const { askBaku } = await import("./bakus.ts");
    const { sendToAll } = await import("./compare.ts");
    const draft = { text: kind === "mention" ? "@Momo  Check" : "Check", files: [attachment] };
    const via: import("./store.ts").DraftSender | undefined = kind === "mention"
      ? askBaku(key, { id: "baku_1", name: "Momo", threadId: "thr_b" } as Baku)
      : kind === "comparison" ? (message, delivery) => sendToAll(["thr_1", "thr_2"], message, delivery) : undefined;
    store.setComposerDraft(key, draft);
    store.flushDrafts();
    const write = localStorage.setItem;
    const quota = vi.spyOn(localStorage, "setItem").mockImplementation((name, value) => {
      if (name === homeDrafts) throw new Error("quota");
      write(name, value);
    });
    await store.sendDraft(key, "auto", via);
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts[holder]).toMatchObject(draft);
    expect(store.getState().sending[holder]).toBeUndefined();
    expect(store.getState().sendErrors[holder]).toMatch(/save/i);
    quota.mockRestore();
    await store.sendDraft(holder, "auto", via);
    expect(send).toHaveBeenCalledTimes(kind === "comparison" ? 2 : 1);
    expect(store.getState().drafts[holder]).toBeUndefined();
    expect(store.readJson(homeDrafts, {})).toEqual({});
  });

  it.each([true, false])("verifies an attachment-only submission after restart (accepted: %s)", async (delivered) => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const send = vi.fn((params: Record<string, unknown>) => {
      daemon.lose!(500);
      throw new Error("Connection closed");
    });
    daemon.answers["threads.send"] = send;
    store.setComposerDraft("thr_1", { files: [attachment] });
    await store.sendDraft("thr_1");
    const saved = store.readJson(homeDrafts, {});
    const { requestId } = send.mock.calls[0]![0];
    expect(saved).toEqual({ thr_1: { text: "", requestId, length: 0, hadFiles: true } });
    const read = vi.fn(() => delivered ? accepted : null);
    daemon.answers["threads.receipt"] = read;
    const second = await startFresh({ [homeDrafts]: saved });
    await second.connect();
    await vi.waitFor(() => expect(read).toHaveBeenCalledExactlyOnceWith({ threadId: "thr_1", requestId }));
    expect(send).toHaveBeenCalledOnce();
    if (delivered) expect(second.store.getState().drafts.thr_1).toBeUndefined();
    else expect(second.store.getState().sendErrors.thr_1).toMatch(/attach/i);
  });
});

describe("A send whose acknowledgement was lost", () => {
  const file = { name: "shot.png", mime: "image/png", dataBase64: "QQ==", size: 1 };
  const attachment = { kind: "attachment", name: file.name, mime: file.mime, size: file.size, path: "/shot.png" };
  const queued = { id: "que_1", threadId: "thr_1", turnId: "turn_1", text: "Check", attachments: [], createdAt: 0 };
  const message = (parts: unknown[]) => ({ id: "msg_1", threadId: "thr_1", turnId: "turn_1", role: "user", parts });

  async function lost(draft: import("./store.ts").ComposerDraft, before: unknown[] = [], receipts = true) {
    daemon.sendReceipts = receipts;
    daemon.answers["threads.receipt"] = () => null;
    daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", status: "idle" }];
    daemon.answers["threads.queue"] = () => before;
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().messages.thr_1).toBeDefined());
    let requestId: unknown;
    daemon.answers["threads.send"] = (params) => {
      requestId = params.requestId;
      daemon.lose!(500);
      throw new Error("Connection closed");
    };
    store.setComposerDraft("thr_1", draft);
    await store.sendDraft("thr_1");
    const reconnect = async (messages: unknown[], queue: unknown[] = []) => {
      daemon.answers["threads.messages"] = () => messages;
      daemon.answers["threads.queue"] = () => queue;
      daemon.open!();
      await vi.waitFor(() => expect(store.getState().messages.thr_1).toBe(messages));
    };
    return { store, reconnect, requestId };
  }

  it.each([true, false])("preserves repeated text when the initial history was incomplete (receipts %s)", async (capable) => {
    daemon.sendReceipts = capable;
    daemon.answers["threads.list"] = () => [{ id: "thr_1", projectId: "prj_1", status: "idle" }];
    daemon.answers["threads.messages"] = () => new Promise(() => {});
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers["threads.send"] = () => {
      daemon.lose!(500);
      throw new Error("Connection closed");
    };
    store.setComposerDraft("thr_1", { text: "continue" });
    await store.sendDraft("thr_1");
    const previous = [message([{ kind: "text", text: "continue" }])];
    daemon.answers["threads.messages"] = () => previous;
    daemon.answers["threads.receipt"] = () => null;
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().messages.thr_1).toBe(previous));
    expect(store.getState().drafts.thr_1?.text).toBe("continue");
    store.flushDrafts();
    expect(store.readJson(homeDrafts, {})).toEqual({ thr_1: "continue" });
  });

  it.each([true, false])("never guesses from identical file metadata (receipts %s)", async (capable) => {
    const { store, reconnect } = await lost({ text: "", files: [file] }, [], capable);
    await reconnect([message([attachment])]);
    expect(store.getState().drafts.thr_1?.files).toEqual([file]);
    expect(store.getState().sendErrors.thr_1).toBeTruthy();
  });

  it("shares a slow receipt check with a manual retry and protects a follow-up", async () => {
    const { store, reconnect, requestId } = await lost({ text: "Check", files: [] });
    let finish!: (answer: unknown) => void;
    const pending = new Promise((resolve) => { finish = resolve; });
    const check = vi.fn(() => pending);
    daemon.answers["threads.receipt"] = check;
    const send = vi.fn();
    daemon.answers["threads.send"] = send;
    await reconnect([]);
    const retry = store.sendDraft("thr_1", "steer");
    expect(check).toHaveBeenCalledWith({ threadId: "thr_1", requestId });
    expect(check).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    store.setComposerDraft("thr_1", { text: "Check\n\nAlso the tests" });
    finish({ status: "queued", turnId: "turn_gone", queueId: "que_gone", position: 1 });
    await retry;
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts.thr_1?.text).toBe("Also the tests");
    expect(store.getState().sendErrors.thr_1).toBeUndefined();
  });

  it.each([false, true])("only reuses the same id after confirmed absence with an unchanged payload (edited %s)", async (edit) => {
    const { store, reconnect, requestId } = await lost({ text: "Check", files: [file] });
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    const send = vi.fn(() => ({ status: "started" }));
    daemon.answers["threads.send"] = send;
    await reconnect([]);
    expect(send).not.toHaveBeenCalled();
    if (edit) store.setComposerDraft("thr_1", { files: [{ ...file, dataBase64: "Qg==" }] });
    await store.sendDraft("thr_1", "steer");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ requestId: edit ? expect.not.stringMatching(String(requestId)) : requestId }));
    expect(store.getState().drafts.thr_1).toBeUndefined();
  });

  it("does not deliver changes typed while the receipt is checked", async () => {
    const { store, reconnect } = await lost({ text: "Check", files: [] });
    let finish!: () => void;
    daemon.answers["threads.receipt"] = () => new Promise((resolve) => { finish = () => resolve(null); });
    const send = vi.fn();
    daemon.answers["threads.send"] = send;
    await reconnect([]);
    const retry = store.sendDraft("thr_1");
    store.setComposerDraft("thr_1", { text: "A private revision" });
    finish();
    await retry;
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts.thr_1?.text).toBe("A private revision");
  });

  it("checks a lost response while the socket remains open", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    const check = vi.fn(() => ({ status: "started", turnId: "turn_1", messageId: "msg_2" }));
    daemon.answers["threads.receipt"] = check;
    daemon.answers["threads.send"] = () => { throw new TransportError("Timed out"); };
    store.setComposerDraft("thr_1", { text: "Go" });
    await store.sendDraft("thr_1");
    await vi.waitFor(() => expect(store.getState().drafts.thr_1).toBeUndefined());
    expect(check).toHaveBeenCalledOnce();
    expect(store.getState().sendErrors.thr_1).toBeUndefined();
  });

  it("restores only the follow-up on restart during a new thread's first send", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const created = { id: "thr_first", projectId: "prj_1", status: "idle" };
    daemon.answers["threads.create"] = () => created;
    let finish!: () => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => { finish = () => resolve({ status: "started" }); });
    store.setComposerDraft(store.NEW_DRAFT, { text: "First", files: [file] });
    const first = store.sendDraft(store.NEW_DRAFT);
    await vi.waitFor(() => expect(finish).toBeDefined());
    store.setComposerDraft(created.id, { text: "Another thought" });
    store.flushDrafts();
    const saved = store.readJson(homeDrafts, {});
    expect(saved).toEqual({ thr_first: expect.objectContaining({ text: "First\n\nAnother thought", requestId: expect.stringMatching(/^[0-9a-f]{32}$/) }) });
    expect(JSON.stringify(saved)).not.toContain(file.dataBase64);
    expect(JSON.stringify(saved)).not.toContain(file.name);
    finish();
    await first;
    daemon.answers["threads.list"] = () => [created];
    daemon.answers["threads.receipt"] = () => ({ status: "started", messageId: "msg_2", turnId: "turn_1" });
    const reloaded = await startFresh({ [homeDrafts]: saved });
    await reloaded.connect();
    await vi.waitFor(() => expect(reloaded.store.getState().drafts.thr_first?.text).toBe("Another thought"));
    expect(reloaded.store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
  });

  it("recognizes an attachment-only message and leaves later files alone", async () => {
    const { store, reconnect } = await lost({ text: "", files: [file] });
    daemon.answers["threads.receipt"] = () => ({ status: "started", turnId: "turn_1", messageId: "msg_2" });
    await vi.waitFor(() => expect(store.getState().stash).not.toBeNull());
    expect(store.stashDraft("thr_1")).toBe("pending");
    const later = { ...file, name: "later.png" };
    store.setComposerDraft("thr_1", { files: [file, later] });
    await reconnect([message([attachment])]);
    expect(store.getState().drafts.thr_1?.files).toEqual([later]);
    expect(store.getState().sendErrors.thr_1).toBeUndefined();
  });

  it("does not mistake another attachment with the same caption for this one", async () => {
    const draft = { text: "Check", files: [file] };
    const { store, reconnect } = await lost(draft);
    await reconnect([message([{ kind: "text", text: "Check" }, { ...attachment, size: 2 }])], [{ ...queued, attachments: [{ ...attachment, name: "other.png" }] }]);
    expect(store.getState().drafts.thr_1).toEqual(draft);
  });

  it("knows an earlier queued turn even after it moved to the conversation", async () => {
    const draft = { text: "Check", files: [] };
    const { store, reconnect } = await lost(draft, [queued]);
    await reconnect([message([{ kind: "text", text: "Check" }])]);
    expect(store.getState().drafts.thr_1).toEqual(draft);
  });

  it("keeps a revised draft when a queued send is confirmed on reconnect", async () => {
    const { store, reconnect } = await lost({ text: "Check", files: [] });
    daemon.answers["threads.receipt"] = () => ({ status: "queued", turnId: "turn_1", queueId: "que_1", position: 1 });
    store.setComposerDraft("thr_1", { text: "Check another file", design: "page" });
    await reconnect([], [queued]);
    expect(store.getState().sendErrors.thr_1).toBeUndefined();
    expect(store.getState().drafts.thr_1).toMatchObject({ text: "Check another file", design: "page" });
  });
});

describe("A comparison follow-up whose acknowledgement was lost", () => {
  const file = { name: "shot.png", mime: "image/png", dataBase64: "QQ==", size: 1, previewUrl: "blob:sent" };
  const draft = { text: "  Check this  ", design: "page" as const, files: [file] };
  const accepted = { status: "queued", turnId: "turn_1", queueId: "que_1", position: 1 };
  const ids = ["thr_1", "thr_2"];

  async function ready(capable = true) {
    daemon.sendReceipts = capable;
    const { store, connect } = await startFresh();
    await connect();
    const { sendToAll } = await import("./compare.ts");
    const { TransportError } = await import("../lib/daemon-client.ts");
    const submit = () => store.sendDraft("cmp_1", "auto", (message, delivery) => sendToAll(ids, message, delivery));
    store.setComposerDraft("cmp_1", draft);
    return { store, submit, TransportError };
  }

  it.each([false, true])("confirms the exact recipients without creating another turn (all replies lost: %s)", async (all) => {
    const { store, submit, TransportError } = await ready();
    const send = vi.fn(({ threadId }: Record<string, unknown>) => {
      if (all || threadId === "thr_1") throw new TransportError("Timed out");
      return accepted;
    });
    const check = vi.fn(() => accepted);
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    await submit();
    const requests = send.mock.calls.map(([params]) => params.requestId);
    expect(new Set(requests).size).toBe(2);
    for (const id of requests) expect(id).toMatch(/^[a-f0-9]{32}$/);
    await vi.waitFor(() => expect(store.getState().drafts.cmp_1).toBeUndefined());
    expect(check).toHaveBeenCalledTimes(all ? 2 : 1);
    expect(check).toHaveBeenCalledWith({ threadId: "thr_1", requestId: requests[0] });
    expect(store.getState().drafts.thr_1).toBeUndefined();
    expect(store.getState().sendErrors.cmp_1).toBeUndefined();
    await submit();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("waits for all proofs before moving a genuinely missed message and its files to one contender", async () => {
    const { store, submit, TransportError } = await ready();
    const send = vi.fn(() => { throw new TransportError("Timed out"); });
    daemon.answers["threads.send"] = send;
    const check = vi.fn(() => { throw new Error("Offline"); });
    daemon.answers["threads.receipt"] = check;
    store.setComposerDraft("thr_2", { text: "Already here" });
    await submit();
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    expect(store.getState().drafts.cmp_1).toEqual(draft);
    expect(store.getState().sendErrors.cmp_1).toBeTruthy();
    await submit();
    expect(send).toHaveBeenCalledTimes(2);
    let finish!: () => void;
    daemon.answers["threads.receipt"] = ({ threadId }) => threadId === "thr_1"
      ? new Promise((resolve) => (finish = () => resolve(accepted))) : null;
    daemon.open!();
    const retry = submit();
    const later = { ...file, previewUrl: "blob:later" };
    store.setComposerDraft("cmp_1", { text: draft.text + "\n\nNext", files: [file, later] });
    finish();
    await retry;
    expect(send).toHaveBeenCalledTimes(2);
    expect(store.getState().drafts.cmp_1).toEqual({ text: "Next", files: [later] });
    expect(store.getState().drafts.thr_1).toBeUndefined();
    expect(store.getState().drafts.thr_2).toEqual({
      text: "Check this\n\nAlready here", design: "page", files: [{ ...file, previewUrl: undefined }],
    });
  });

  it("checks every destination on reload, including a reply still in flight at shutdown", async () => {
    const { store, submit } = await ready();
    let finish!: () => void;
    const send = vi.fn(({ threadId }: Record<string, unknown>) => threadId === "thr_1"
      ? new Promise((resolve) => (finish = () => resolve(accepted))) : accepted);
    daemon.answers["threads.send"] = send;
    const pending = submit();
    const saved = store.readJson(homeDrafts, {});
    expect(JSON.stringify(saved)).not.toContain(file.dataBase64);
    expect(JSON.stringify(saved)).not.toContain(file.name);
    finish();
    await pending;
    const check = vi.fn(() => accepted);
    daemon.answers["threads.receipt"] = check;
    const restarted = await startFresh({ [homeDrafts]: saved });
    await restarted.connect();
    for (const [{ threadId, requestId }] of send.mock.calls) expect(check).toHaveBeenCalledWith({ threadId, requestId });
    expect(send).toHaveBeenCalledTimes(2);
    expect(restarted.store.getState().drafts.cmp_1).toBeUndefined();
  });

  it("preserves a contender's earlier submission when it also needs the missed follow-up", async () => {
    const { store, submit } = await ready();
    let finish!: () => void;
    daemon.answers["threads.send"] = ({ threadId, text }) => {
      if (text === "Earlier") return new Promise((resolve) => (finish = () => resolve(accepted)));
      if (threadId === "thr_1") throw new Error("Busy");
      return accepted;
    };
    store.setComposerDraft("thr_1", { text: "Earlier" });
    const earlier = store.sendDraft("thr_1");
    await submit();
    expect(store.readJson(homeDrafts, {})).toMatchObject({ thr_1: { requestId: expect.any(String) } });
    finish();
    await earlier;
    expect(store.getState().drafts.thr_1).toMatchObject({ text: "Check this", design: "page", files: [{ name: file.name }] });
  });

  it("does not resend after a disconnect unless every receipt is absent and the user asks", async () => {
    const { store, submit, TransportError } = await ready();
    const send = vi.fn((_params: Record<string, unknown>) => {
      daemon.lose!(500);
      throw new TransportError("Disconnected");
    });
    daemon.answers["threads.send"] = send;
    await submit();
    const check = vi.fn(() => null);
    daemon.answers["threads.receipt"] = check;
    const retry = vi.fn((_params: Record<string, unknown>) => accepted);
    daemon.answers["threads.send"] = retry;
    daemon.open!();
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(retry).not.toHaveBeenCalled();
    expect(store.getState().drafts.cmp_1).toEqual(draft);
    await submit();
    expect(retry.mock.calls).toEqual(send.mock.calls);
    store.setComposerDraft("cmp_1", draft);
    await submit();
    expect(new Set(retry.mock.calls.map(([params]) => params.requestId)).size).toBe(4);
  });

  it.each([false, true])("keeps a refused draft and treats the next click as a new submission (receipts %s)", async (capable) => {
    const { store, submit } = await ready(capable);
    const send = vi.fn((_params: Record<string, unknown>) => { throw new Error("Refused"); });
    const check = vi.fn();
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    await submit();
    expect(store.getState().drafts.cmp_1).toEqual(draft);
    expect(store.getState().sendErrors.cmp_1).toBe("Refused");
    await submit();
    expect(check).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(4);
    if (capable) expect(new Set(send.mock.calls.map(([params]) => params.requestId)).size).toBe(4);
    else for (const [params] of send.mock.calls) expect(params).not.toHaveProperty("requestId");
  });
});

describe("A queued message taken back", () => {
  const queued = { id: "que_1", threadId: "thr_1", turnId: "turn_2", text: "Then the tests", attachments: [], createdAt: 0 };

  it("reports a message that went out after the preview without copying it", async () => {
    daemon.draftPreview = true;
    const { store, connect } = await startFresh();
    await connect();
    store.setComposerDraft("thr_1", { text: "My draft" });
    daemon.answers["threads.draft"] = () => ({ text: queued.text, attachments: [] });
    daemon.answers["threads.dequeue"] = () => ({ ok: false });
    await expect(store.editQueued("thr_1", queued)).rejects.toThrow(/no longer in the queue/);
    expect(store.getState().drafts.thr_1?.text).toBe("My draft");
    // When the last queued item went out there is no queue left to display the error.
    expect(store.getState().notice?.text).toMatch(/no longer in the queue/);
  });

  it.each(["threads.dequeue", "threads.rewind"])("does not send a draft while %s is putting a message back", async (method) => {
    const { store, connect } = await startFresh();
    await connect();
    const original = { name: "original.txt", mime: "text/plain", dataBase64: "QQ==", size: 1 };
    const recovered = { ...original, name: "recovered.txt" };
    const text = "  And the docs\n";
    store.setComposerDraft("thr_1", { text, files: [original], design: "page" });
    let recover!: () => void;
    daemon.answers[method] = () => new Promise((resolve) => {
      recover = () => resolve({ ok: true, text: queued.text, attachments: [recovered] });
    });
    let accept: (() => void) | undefined;
    const send = vi.fn(() => new Promise((resolve) => {
      accept = () => resolve({ status: "started" });
    }));
    daemon.answers["threads.send"] = send;
    const editing = method === "threads.dequeue" ? store.editQueued("thr_1", queued) : store.rewindThread("thr_1", "msg_1", false);
    const sent = store.sendDraft("thr_1");
    recover();
    await editing;
    accept?.();
    await sent;
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts.thr_1).toEqual({ text: queued.text + "\n\n" + text, files: [recovered, original], design: "page" });
    expect(store.getState().sending.thr_1).toBeUndefined();
  });

  it("leaves the queued message in place if a send is already running", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let accept!: () => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => (accept = () => resolve({ status: "started" })));
    const dequeue = vi.fn(() => ({ ok: true }));
    daemon.answers["threads.dequeue"] = dequeue;
    store.setComposerDraft("thr_1", { text: "And the docs" });
    const sent = store.sendDraft("thr_1");
    await expect(store.editQueued("thr_1", queued)).rejects.toThrow();
    await expect(store.rewindThread("thr_1", "msg_1", false)).rejects.toThrow();
    expect(dequeue).not.toHaveBeenCalled();
    accept();
    await sent;
    await store.editQueued("thr_1", queued);
    expect(store.getState().drafts.thr_1?.text).toBe(queued.text);
  });

  it("keeps other drafts available and releases the composer after a failed recovery", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let fail!: (error: Error) => void;
    daemon.answers["threads.dequeue"] = () => new Promise((_, reject) => (fail = reject));
    store.setComposerDraft("thr_1", { text: "Keep" });
    store.setComposerDraft("thr_2", { text: "Independent" });
    const editing = store.editQueued("thr_1", queued);
    await store.sendDraft("thr_2");
    expect(store.getState().drafts.thr_2).toBeUndefined();
    fail(new Error("Cannot recover"));
    await expect(editing).rejects.toThrow("Cannot recover");
    expect(store.getState().drafts.thr_1?.text).toBe("Keep");
    await store.sendDraft("thr_1");
    expect(store.getState().drafts.thr_1).toBeUndefined();
  });

  it("goes before what is typed, with its files, unless it just went out", async () => {
    const image = { name: "a.png", mime: "image/png", dataBase64: "QQ==", size: 1 };
    daemon.answers["threads.dequeue"] = () => ({ ok: true, attachments: [image] });
    const { store, connect } = await startFresh();
    await connect();
    store.setComposerDraft("thr_1", { text: "And the docs" });
    await store.editQueued("thr_1", queued);
    expect(store.getState().drafts.thr_1).toMatchObject({ text: "Then the tests\n\nAnd the docs", files: [{ ...image, previewUrl: "data:image/png;base64,QQ==" }] });
    daemon.answers["threads.dequeue"] = () => ({ ok: false, attachments: [] });
    await store.editQueued("thr_2", queued);
    expect(store.getState().drafts.thr_2).toBeUndefined();
  });
});

it("keeps the confirmed rewind boundary while an incoming turn replaces the visible history", async () => {
  daemon.draftPreview = true;
  const { store, connect } = await startFresh();
  await connect();
  const show = (last: string) => store.set({ messages: { thr_1: [{ id: "request" }, { id: last }] as Message[] } });
  show("seen");
  store.setComposerDraft("thr_1", { text: "My notes" });
  daemon.answers["threads.draft"] = () => {
    show("newer");
    return { text: "First request", attachments: [] };
  };
  const rewind = vi.fn((_params: Record<string, unknown>) => { throw new Error("Conversation changed"); });
  daemon.answers["threads.rewind"] = rewind;
  await expect(store.rewindThread("thr_1", "request", false)).rejects.toThrow("Conversation changed");
  expect(rewind).toHaveBeenCalledExactlyOnceWith({
    threadId: "thr_1", messageId: "request", restoreFiles: false, includeAttachments: false, expectedLastMessageId: "seen",
  });
  expect(store.getState().drafts.thr_1?.text).toBe("My notes");
  expect(store.getState().sending.thr_1).toBeUndefined();
});

describe.each(["queue", "message"] as const)("Recovering a draft from a %s", (source) => {
  const threadId = "thr_1";
  const queueId = "q_1";
  const messageId = "msg_1";
  const queued = { id: queueId, threadId, turnId: "turn_1", createdAt: 0, attachments: [], text: "Old label" };
  const image = { name: "shot.png", mime: "image/png", dataBase64: "QQ==", size: 1 };
  const preview = { text: "  Recover this\n", design: "poster" as const, attachments: [image] };
  const extra = { name: "draft.txt", mime: "text/plain", dataBase64: "Qg==", size: 1 };
  const method = source === "queue" ? "threads.dequeue" : "threads.rewind";
  const accepted = source === "queue" ? { ok: true } : { text: preview.text, design: preview.design, restored: true };

  async function ready(capable = true, saved: Record<string, unknown> = {}) {
    daemon.draftPreview = capable;
    const { store, connect } = await startFresh(saved);
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    const read = vi.fn(() => preview);
    const mutate = vi.fn(() => accepted);
    daemon.answers["threads.draft"] = read;
    daemon.answers[method] = mutate;
    const recover = () => source === "queue" ? store.editQueued(threadId, queued) : store.rewindThread(threadId, messageId, true);
    return { store, read, mutate, recover, TransportError };
  }

  it("reads the original once and requests no second copy of its files", async () => {
    const { store, read, mutate, recover } = await ready();
    await recover();
    expect(read).toHaveBeenCalledExactlyOnceWith(source === "queue" ? { threadId, source, queueId } : { threadId, source, messageId });
    expect(read).toHaveBeenCalledBefore(mutate);
    expect(mutate).toHaveBeenCalledExactlyOnceWith(source === "queue" ? { threadId, queueId } : { threadId, messageId, restoreFiles: true, includeAttachments: false });
    expect(store.getState().drafts[threadId]).toEqual({
      text: preview.text, design: preview.design, files: [{ ...image, previewUrl: "data:image/png;base64,QQ==" }],
    });
    expect(store.getState().sendErrors[threadId]).toBeUndefined();
  });

  it("keeps the original single request on older daemons", async () => {
    const { store, read, recover } = await ready(false);
    const mutate = vi.fn(() => ({ ...accepted, attachments: [image] }));
    daemon.answers[method] = mutate;
    await recover();
    expect(read).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledExactlyOnceWith(source === "queue" ? { threadId, queueId, files: true } : { threadId, messageId, restoreFiles: true });
    expect(store.getState().drafts[threadId]).toMatchObject({ text: source === "queue" ? queued.text : preview.text, files: [image] });
  });

  it("does not mutate when reading the original fails", async () => {
    const { store, mutate, recover, TransportError } = await ready();
    daemon.answers["threads.draft"] = () => { throw new TransportError("No preview"); };
    await expect(recover()).rejects.toThrow("No preview");
    expect(mutate).not.toHaveBeenCalled();
    expect(store.getState().drafts[threadId]).toBeUndefined();
    expect(store.getState().sending[threadId]).toBeUndefined();
  });

  it("does not remove an original whose attachments could not be prepared", async () => {
    const { store, mutate, recover } = await ready();
    daemon.answers["threads.draft"] = () => ({ text: preview.text, attachments: [{ name: image.name }] });
    await expect(recover()).rejects.toThrow();
    expect(mutate).not.toHaveBeenCalled();
    expect(store.getState().drafts[threadId]).toBeUndefined();
  });

  it.each(["reconnect", "switch"])("stops after the read on a %s", async (change) => {
    const { store, mutate, recover } = await ready();
    let finish!: () => void;
    daemon.answers["threads.draft"] = () => new Promise((resolve) => (finish = () => resolve(preview)));
    const pending = recover();
    expect(mutate).not.toHaveBeenCalled();
    if (change === "switch") await switchComputer(store, { ...home, token: "other" });
    else daemon.open!();
    finish();
    await expect(pending).rejects.toThrow();
    expect(mutate).not.toHaveBeenCalled();
    expect(store.getState().drafts[threadId]).toBeUndefined();
    if (change === "switch") await switchComputer(store, home);
    expect(store.getState().drafts[threadId]).toBeUndefined();
    expect(store.getState().sending[threadId]).toBeUndefined();
  });

  it("leaves an existing draft alone on a definite refusal", async () => {
    const { store, recover } = await ready();
    const draft = { text: "Already typed", files: [extra] };
    store.setComposerDraft(threadId, draft);
    daemon.answers[method] = () => { throw new Error("Cannot change this thread"); };
    await expect(recover()).rejects.toThrow("Cannot change this thread");
    expect(store.getState().drafts[threadId]).toEqual(draft);
    expect(store.getState().sendErrors[threadId]).toBeUndefined();
    expect(store.readJson(homeDrafts, {})).toEqual({ [threadId]: draft.text });
  });

  it("keeps the original when the preview cannot be saved", async () => {
    const { store, recover, mutate } = await ready();
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    await expect(recover()).rejects.toThrow(/save/i);
    expect(mutate).not.toHaveBeenCalled();
    expect(store.getState().drafts[threadId]).toBeUndefined();
    expect(store.getState().sending[threadId]).toBeUndefined();
  });

  it("keeps the original when another window has a newer draft", async () => {
    const { store, recover, mutate } = await ready();
    store.writeJson(homeDrafts, { [threadId]: "Newer" });
    await expect(recover()).rejects.toThrow(/save/i);
    expect(mutate).not.toHaveBeenCalled();
    expect(store.readJson(homeDrafts, {})).toEqual({ [threadId]: "Newer" });
  });

  it.each([false, true])("retains a revised copy just once on retry after an edit, with reload: %s", async (reload) => {
    const first = await ready();
    daemon.answers[method] = () => { throw new first.TransportError("No reply"); };
    await expect(first.recover()).rejects.toThrow(/draft/i);
    const text = preview.text + "Another note";
    first.store.setComposerDraft(threadId, { text });
    first.store.flushDrafts();
    const saved = first.store.readJson(homeDrafts, {});
    expect(JSON.stringify(saved)).not.toContain(image.dataBase64);
    daemon.answers[method] = () => accepted;
    const { store, recover } = reload ? await ready(true, { [homeDrafts]: saved }) : first;
    expect(store.getState().drafts[threadId]).toMatchObject({ text, design: preview.design });
    if (reload) expect(store.getState().sendErrors[threadId]).toMatch(/attach/i);
    await recover();
    expect(store.getState().drafts[threadId]).toMatchObject({ text, design: preview.design, files: [image] });
    expect(store.readJson(homeDrafts, {})).toEqual({ [threadId]: text });
    expect(store.getState().sendErrors[threadId]).toBeUndefined();
  });

  it("keeps one copy, including later additions, on timeout and retry", async () => {
    const { store, recover, TransportError } = await ready();
    let fail!: (e: Error) => void;
    daemon.answers[method] = () => new Promise((_, reject) => (fail = reject));
    const pending = recover();
    await vi.waitFor(() => expect(fail).toBeDefined(), { interval: 1 });
    store.setComposerDraft(threadId, { text: " Another note\n", files: [extra], design: "page" });
    fail(new TransportError("Timed out"));
    await expect(pending).rejects.toThrow(/draft/i);
    const restored = store.getState().drafts[threadId];
    expect(restored).toMatchObject({ text: preview.text + "\n\n Another note\n", design: "page", files: [image, extra] });
    expect(store.getState().sendErrors[threadId]).toMatch(/draft/i);
    expect(store.readJson(homeDrafts, {})).toMatchObject({ [threadId]: {
      text: restored?.text, recovering: [source === "queue" ? "queue:q_1" : "message:msg_1"], hadFiles: true,
    } });
    expect(store.getState().sending[threadId]).toBeUndefined();
    let finish!: () => void;
    daemon.answers[method] = () => new Promise((resolve) => (finish = () => resolve(accepted)));
    const retry = recover();
    await vi.waitFor(() => expect(finish).toBeDefined(), { interval: 1 });
    store.setComposerDraft(threadId, { text: restored!.text + "A later note" });
    finish();
    await retry;
    expect(store.getState().drafts[threadId]).toEqual({ ...restored, text: restored!.text + "A later note" });
    expect(store.getState().sendErrors[threadId]).toBeUndefined();
  });

  it("saves a lost mutation reply with its original computer", async () => {
    const { store, recover, TransportError } = await ready();
    let fail!: (e: Error) => void;
    daemon.answers[method] = () => new Promise((_, reject) => (fail = reject));
    const pending = recover();
    await vi.waitFor(() => expect(fail).toBeDefined(), { interval: 1 });
    await switchComputer(store, { ...home, token: "other" });
    store.setComposerDraft(threadId, { text: "On the second computer" });
    fail(new TransportError("Connection closed"));
    await expect(pending).rejects.toThrow(/draft/i);
    expect(store.getState().drafts[threadId]).toEqual({ text: "On the second computer", files: [] });
    expect(store.getState().sendErrors[threadId]).toBeUndefined();
    await switchComputer(store, home);
    expect(store.getState().drafts[threadId]).toMatchObject({ text: preview.text, files: [image] });
    expect(store.getState().sendErrors[threadId]).toMatch(/draft/i);
  });
});

describe("A message sent from a thread", () => {
  const message: Message = {
    id: "msg_1", threadId: "thr_1", turnId: "turn_1", role: "user", state: "complete", createdAt: 0, updatedAt: 0,
    parts: [{ kind: "text", text: "Try again" }, { kind: "design", of: "poster" }, { kind: "answer", to: "msg_0" }],
  };

  it("sends a retry once even when asked twice before the daemon answers", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (result: unknown) => void;
    const send = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    daemon.answers["threads.send"] = send;
    const first = store.resend(message);
    const second = store.resend({ ...message });
    expect(send).toHaveBeenCalledExactlyOnceWith({
      threadId: "thr_1", text: "Try again", design: "poster", answerTo: "msg_0", filesOf: "msg_1", delivery: "now",
    });
    finish({ status: "started" });
    await Promise.all([first, second]);
    expect(store.getState().sentTo).toEqual({ threadId: "thr_1" });
    expect(store.readJson("yume.githubStar", null)).toMatchObject({ count: 1 });
  });

  it("verifies the exact retry after reconnect instead of sending its files twice", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const send = vi.fn((_params: Record<string, unknown>) => {
      daemon.lose!(500);
      throw new Error("Offline");
    });
    daemon.answers["threads.send"] = send;
    await expect(store.resend(message)).rejects.toThrow(/uncertain/);
    const requestId = send.mock.calls[0]![0].requestId;
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(send.mock.calls[0]![0]).toMatchObject({
      filesOf: message.id, text: "Try again", design: "poster", answerTo: "msg_0", delivery: "now",
    });
    const check = vi.fn(() => ({ status: "started", turnId: "turn_2", messageId: "msg_2" }));
    daemon.answers["threads.receipt"] = check;
    daemon.open!();
    await Promise.all([store.resend(message), store.resend({ ...message })]);
    expect(check).toHaveBeenCalledExactlyOnceWith({ threadId: message.threadId, requestId });
    expect(send).toHaveBeenCalledOnce();
    expect(store.readJson("yume.githubStar", null)).toMatchObject({ count: 1 });
    expect(store.getState().sentTo).toEqual({ threadId: message.threadId });
  });

  it("keeps a retry on its original computer when the same message ID exists elsewhere", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const sent = { status: "started", turnId: "turn_2", messageId: "msg_2" };
    const send = vi.fn((_params: Record<string, unknown>) => sent).mockImplementationOnce(() => {
      daemon.lose!(500);
      throw new Error("Offline");
    });
    const check = vi.fn(() => sent);
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    await expect(store.resend(message)).rejects.toThrow();
    await switchComputer(store, { ...home, token: "other" });
    await store.resend(message);
    expect(check).not.toHaveBeenCalled();
    expect(send.mock.calls[1]![0].requestId).not.toBe(send.mock.calls[0]![0].requestId);
    await switchComputer(store, home);
    await store.resend(message);
    expect(check).toHaveBeenCalledExactlyOnceWith({ threadId: message.threadId, requestId: send.mock.calls[0]![0].requestId });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("checks a retry still in flight on the previous connection and counts the turn once", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const accepted = { status: "started", turnId: "turn_2", messageId: "msg_2" };
    let finish!: () => void;
    const send = vi.fn<() => unknown>(() => accepted)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(accepted))));
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = () => accepted;
    const old = store.resend(message);
    daemon.open!();
    await store.resend(message);
    finish();
    await old;
    expect(send).toHaveBeenCalledOnce();
    expect(store.readJson("yume.githubStar", null)).toMatchObject({ count: 1 });
  });

  it("reuses the retry proof only for confirmed absence and generates a new one after a refusal", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    const send = vi.fn((_params: Record<string, unknown>) => ({ status: "started" }))
      .mockImplementationOnce(() => { throw new TransportError("Timed out"); })
      .mockImplementationOnce(() => { throw new Error("Busy"); });
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = () => null;
    await expect(store.resend(message)).rejects.toThrow(/did not receive/);
    expect(send).toHaveBeenCalledOnce();
    await expect(store.resend(message)).rejects.toThrow("Busy");
    await store.resend(message);
    const [first, second, third] = send.mock.calls.map(([params]) => params.requestId);
    expect(first).toMatch(/^[a-f0-9]{32}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("keeps a private follow-up intact while its original receipt is checked", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    let current = true;
    const action = { key: "follow-up", intent: Symbol(), current: () => current };
    const send = vi.fn((_params: Record<string, unknown>) => { throw new TransportError("Timed out"); });
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = () => { throw new Error("Offline"); };
    const deliver = () => store.send("thr_1", { text: "Follow-up", files: [] }, "steer", action);
    await expect(deliver()).rejects.toThrow(/uncertain/);
    let finish!: () => void;
    daemon.answers["threads.receipt"] = () => new Promise((resolve) => (finish = () => resolve(null)));
    const retry = deliver();
    current = false;
    finish();
    await expect(retry).rejects.toThrow(/changed/);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ delivery: "steer", requestId: expect.any(String) }));
  });

  it("tracks interactive answers, artifact fixes and merge conflicts separately without saving their contents", async () => {
    daemon.sendReceipts = true;
    const { store, connect, data } = await startFresh();
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    const send = vi.fn((_params: Record<string, unknown>) => { throw new TransportError("Timed out"); });
    const check = vi.fn(() => ({ status: "queued", queueId: "q", turnId: "turn", position: 1 }));
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    const input = { text: "Private answer", files: [] };
    await store.send("thr_1", { ...input, answerTo: "block" });
    await store.send("thr_1", input, "auto", { key: "artifact:1:id" });
    await store.askToSolve("thr_1", "Merge conflict in private.txt", "main");
    expect(new Set(send.mock.calls.map(([params]) => params.requestId)).size).toBe(3);
    for (const [{ threadId, requestId }] of send.mock.calls) expect(check).toHaveBeenCalledWith({ threadId, requestId });
    expect(JSON.stringify([...data])).not.toContain("Private answer");
    expect(JSON.stringify([...data])).not.toContain("private.txt");
  });

  it("does not suppress another control or silently accept a changed interactive answer", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { TransportError } = await import("../lib/daemon-client.ts");
    const accepted = { status: "started", turnId: "turn", messageId: "msg" };
    const send = vi.fn((_params: Record<string, unknown>) => accepted)
      .mockImplementationOnce(() => { throw new TransportError("Timed out"); });
    const check = vi.fn(() => accepted).mockImplementationOnce(() => { throw new Error("Offline"); });
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    const answer = (text: string, answerTo: string) => store.send("thr_1", { text, files: [], answerTo });
    await expect(answer("First", "widget")).rejects.toThrow(/uncertain/);
    await answer("Second", "other");
    await store.askToSolve("thr_1", "Merge conflict in file", "main");
    expect(check).toHaveBeenCalledOnce();
    await expect(answer("Changed", "widget")).rejects.toThrow(/earlier message was delivered/);
    expect(send).toHaveBeenCalledTimes(3);
    await answer("Changed", "widget");
    expect(send).toHaveBeenCalledTimes(4);
    expect(new Set(send.mock.calls.map(([params]) => params.requestId)).size).toBe(4);
  });

  it("does not collapse retries for two different threads with matching message IDs", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const send = vi.fn((_params: Record<string, unknown>) => ({ status: "started" }));
    daemon.answers["threads.send"] = send;
    await Promise.all([store.resend(message), store.resend({ ...message, threadId: "another" })]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![0].requestId).not.toBe(send.mock.calls[1]![0].requestId);
  });

  it("refuses a retry behind a competing turn and allows it again once idle", async () => {
    const { store, connect } = await startFresh();
    await connect();
    daemon.answers["threads.send"] = ({ delivery }) => {
      if (delivery === "now") throw new Error("Already running");
      return { status: "queued" };
    };
    await expect(store.resend(message)).rejects.toThrow("Already running");
    expect(store.getState().sentTo).toBeNull();
    expect(store.readJson("yume.githubStar", null)).toBeNull();
    daemon.answers["threads.send"] = () => ({ status: "started" });
    await store.resend(message);
    expect(store.getState().sentTo).toEqual({ threadId: "thr_1" });
  });

  it("ignores an old retry after a reconnect, without blocking another one", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (result: unknown) => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => (finish = resolve));
    const old = store.resend(message);
    daemon.open!();
    const send = vi.fn(() => ({ status: "started" }));
    daemon.answers["threads.send"] = send;
    const current = store.resend(message);
    expect(send).toHaveBeenCalledTimes(1);
    await current;
    store.set({ sentTo: null });
    finish({ status: "started" });
    await old;
    expect(store.getState().sentTo).toBeNull();
    expect(store.readJson("yume.githubStar", null)).toMatchObject({ count: 1 });
  });

  it("does not jump or prompt on the next connection for a late acknowledgement", async () => {
    const { store, connect } = await startFresh();
    await connect();
    let finish!: (result: unknown) => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => (finish = resolve));
    store.setComposerDraft("thr_1", { text: "Send now" });
    const sent = store.sendDraft("thr_1");
    daemon.open!();
    finish({ status: "started" });
    await sent;
    expect(store.getState().sentTo).toBeNull();
    expect(store.readJson("yume.githubStar", null)).toBeNull();
    expect(store.getState().drafts.thr_1).toBeUndefined();
  });

  it("brings its conversation back to the bottom, unless it waits its turn", async () => {
    daemon.answers["threads.send"] = () => ({ status: "queued" });
    const { store, connect } = await startFresh();
    await connect();
    const message = { text: "Then the tests", files: [] };
    await store.send("thr_1", message);
    expect(store.getState().sentTo).toBeNull();
    await store.send("thr_1", message, "steer");
    expect(store.getState().sentTo).toEqual({ threadId: "thr_1" });
    daemon.answers["threads.send"] = () => ({ status: "started" });
    await store.send("thr_2", message);
    expect(store.getState().sentTo).toEqual({ threadId: "thr_2" });
  });
});

describe("Comparison", () => {
  it("leaves a new lineup in place if the previous comparison starts late", async () => {
    const { store, connect } = await startFresh();
    await connect();
    const { sendToLineup, setLineup } = await import("./compare.ts");
    const first = ["codex", "claude-code"].map((providerId) => ({ providerId, model: null, effort: null }));
    const next = first.toReversed();
    const comparison = { id: "cmp_1", projectId: "prj_1", threadIds: ["a", "b"] } as Comparison;
    let finish!: (result: Comparison) => void;
    daemon.answers["compare.start"] = () => new Promise<Comparison>((resolve) => (finish = resolve));
    store.startNewThread("prj_1");
    setLineup(first);
    store.setComposerDraft(store.NEW_DRAFT, { text: "Compare" });
    const sending = store.sendDraft(store.NEW_DRAFT, "auto", sendToLineup);
    setLineup(next);
    daemon.emit!({ type: "compare.updated", comparison });
    finish(comparison);
    await sending;
    expect(store.getState()).toMatchObject({ activeComparisonId: null, lineup: next, comparisons: [comparison] });
    expect(store.getState().drafts[store.NEW_DRAFT]).toBeUndefined();
  });

  it("makes way for the contender left, once the others are deleted", async () => {
    const [a, b] = ["thr_1", "thr_2"].map((id) => ({ id, projectId: "prj_1", status: "idle", archivedAt: null }) as Thread);
    daemon.answers["threads.list"] = () => [a, b];
    daemon.answers["compare.list"] = () => [{ id: "cmp_1", projectId: "prj_1", title: "Dark mode", threadIds: ["thr_1", "thr_2"], keptThreadId: null }];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().comparisons).toHaveLength(1));
    await store.selectComparison("cmp_1");
    // In the order the daemon tells it.
    daemon.emit!({ type: "compare.deleted", comparisonId: "cmp_1", leftThreadId: "thr_2" });
    daemon.emit!({ type: "thread.deleted", threadId: "thr_1", projectId: "prj_1" });
    expect(store.getState()).toMatchObject({ comparisons: [], activeComparisonId: null, activeThreadId: "thr_2" });
  });
});

describe("Bakus", () => {
  const own = { id: "thr_1", projectId: "prj_1", status: "idle", archivedAt: null } as Thread;
  const room = { id: "thr_b", projectId: "prj_0", status: "idle", archivedAt: null, bakuId: "baku_1" } as Thread;
  const baku = { id: "baku_1", name: "Momo", threadId: room.id } as Baku;
  const accepted = { status: "queued", turnId: "turn_b", queueId: "q", position: 1 };
  const draft = { text: "@Momo  Check", files: [{ name: "m.txt", mime: "text/plain", dataBase64: "QQ==", size: 1 }] };
  const errand = { bakuId: baku.id, turnIds: [accepted.turnId] };
  const other = { ...home, token: "other" };

  it("verifies a mention in its room and leaves later edits on the source composer", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const { TransportError } = await import("../lib/daemon-client.ts");
    const send = vi.fn((_params: Record<string, unknown>) => {
      daemon.lose!(500);
      throw new TransportError("Connection closed");
    });
    daemon.answers["threads.send"] = send;
    store.setComposerDraft(own.id, draft);
    await store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    const requestId = send.mock.calls[0]![0].requestId;
    expect(requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ threadId: room.id, text: "Check", attachments: [expect.objectContaining({ dataBase64: "QQ==" })] }));
    let finish!: () => void;
    const check = vi.fn(() => new Promise((resolve) => (finish = () => resolve(accepted))));
    daemon.answers["threads.receipt"] = check;
    daemon.open!();
    const retry = store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    expect(check).toHaveBeenCalledExactlyOnceWith({ threadId: room.id, requestId });
    store.setComposerDraft(own.id, { text: "Later" });
    finish();
    await retry;
    expect(send).toHaveBeenCalledOnce();
    expect(store.getState().drafts[own.id]).toEqual({ text: "Later", files: [] });
    expect(store.getState().errands[own.id]).toEqual([errand]);
    expect(store.getState().sendErrors[own.id]).toBeUndefined();
  });

  it("recovers a mention from the home screen after a restart without creating a thread", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const key = store.NEW_DRAFT;
    const create = vi.fn();
    const send = vi.fn(() => {
      daemon.lose!(500);
      throw new Error("Offline");
    });
    daemon.answers["threads.create"] = create;
    daemon.answers["threads.send"] = send;
    store.setComposerDraft(key, draft);
    await store.sendDraft(key, "auto", askBaku(key, baku));
    const saved = store.readJson(homeDrafts, {});
    expect(JSON.stringify(saved)).not.toContain("QQ==");
    daemon.answers["threads.receipt"] = () => accepted;
    const restarted = await startFresh({ [homeDrafts]: saved });
    await restarted.connect();
    expect(restarted.store.getState().drafts[key]).toBeUndefined();
    expect(restarted.store.getState().errands[key]).toEqual([errand]);
    expect(create).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps an acknowledged Baku turn with its own computer even if a different one is on screen", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const submit = () => store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    let finish!: () => void;
    daemon.answers["threads.send"] = () => new Promise((resolve) => (finish = () => resolve(accepted)));
    store.setComposerDraft(own.id, draft);
    const initial = submit();
    await vi.waitFor(() => expect(finish).toBeDefined());
    await switchComputer(store, other);
    daemon.answers["threads.send"] = () => ({ ...accepted, turnId: "other" });
    store.setComposerDraft(own.id, draft);
    await submit();
    finish();
    await initial;
    expect(store.getState().errands[own.id]).toEqual([{ ...errand, turnIds: ["other"] }]);
    await switchComputer(store, home);
    await vi.waitFor(() => expect(store.getState().drafts[own.id]).toBeUndefined());
    expect(store.getState().errands[own.id]).toEqual([errand]);
    expect(store.readJson(`yume.errands.${homeId}`, {})).toEqual({ [own.id]: [errand] });
  });

  it("migrates existing errands to the original computer alone", async () => {
    const saved = { [own.id]: [errand] };
    const { store, connect, data } = await startFresh({ "yume.errands": saved });
    await connect();
    expect(store.getState().errands).toEqual(saved);
    expect(data.has("yume.errands")).toBe(false);
    await switchComputer(store, other);
    expect(store.getState().errands).toEqual({});
    await switchComputer(store, home);
    expect(store.getState().errands).toEqual(saved);
  });

  it("keeps a busy Baku's older turn when the next queued reply is verified after a timeout", async () => {
    daemon.sendReceipts = true;
    const saved = { [own.id]: [{ ...errand, turnIds: ["earlier"] }] };
    const { store, connect } = await startFresh({ [`yume.errands.${homeId}`]: saved });
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const { TransportError } = await import("../lib/daemon-client.ts");
    daemon.answers["threads.queue"] = () => [{ turnId: "earlier" }];
    daemon.answers["threads.send"] = () => { throw new TransportError("Timed out"); };
    daemon.answers["threads.receipt"] = () => accepted;
    store.setComposerDraft(own.id, draft);
    await store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    await vi.waitFor(() => expect(store.getState().errands[own.id]).toEqual([{ ...errand, turnIds: ["earlier", accepted.turnId] }]));
  });

  it("blocks an unverified mention on an older daemon until its original receipt can be read", async () => {
    daemon.sendReceipts = true;
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const send = vi.fn(() => {
      daemon.lose!(500);
      throw new Error("Offline");
    });
    daemon.answers["threads.send"] = send;
    store.setComposerDraft(own.id, draft);
    await store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    daemon.sendReceipts = false;
    daemon.open!();
    await store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    expect(store.getState().sendErrors[own.id]).toMatch(/compatible/);
    expect(store.getState().drafts[own.id]).toEqual(draft);
    expect(send).toHaveBeenCalledOnce();
    daemon.sendReceipts = true;
    daemon.answers["threads.receipt"] = () => accepted;
    daemon.open!();
    await vi.waitFor(() => expect(store.getState().drafts[own.id]).toBeUndefined());
    expect(store.getState().errands[own.id]).toEqual([errand]);
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([false, true])("keeps refused mentions intact without inventing an errand (receipts %s)", async (capable) => {
    daemon.sendReceipts = capable;
    const { store, connect } = await startFresh();
    await connect();
    const { askBaku } = await import("./bakus.ts");
    const send = vi.fn((_params: Record<string, unknown>) => { throw new Error("Refused"); });
    const check = vi.fn();
    daemon.answers["threads.send"] = send;
    daemon.answers["threads.receipt"] = check;
    store.setComposerDraft(own.id, draft);
    await store.sendDraft(own.id, "auto", askBaku(own.id, baku));
    expect(store.getState().drafts[own.id]).toEqual(draft);
    expect(store.getState().sendErrors[own.id]).toBe("Refused");
    expect(store.getState().errands).toEqual({});
    expect(check).not.toHaveBeenCalled();
    expect("requestId" in send.mock.calls[0]![0]).toBe(capable);
  });

  it("does not bring Baku mentions back when the beta was disabled during a list read", async () => {
    daemon.answers["settings.get"] = () => ({ bakus: true });
    const { store, connect } = await startFresh();
    await connect();
    const { getBakus, loadBakus } = await import("./bakus.ts");
    let finish!: (result: unknown) => void;
    daemon.answers["bakus.list"] = () => new Promise((resolve) => (finish = resolve));
    const pending = loadBakus();
    daemon.emit!({ type: "settings.updated", settings: { ...store.getState().settings!, bakus: false } });
    finish({ bakus: [{ id: "baku_1", name: "Momo" }], states: [], browser: "Old" });
    await pending;
    expect(getBakus()).toMatchObject({ bakus: null, browser: null, loadError: null });
  });

  it("never opens the room of a Baku on its own at startup", async () => {
    daemon.answers["threads.list"] = () => [{ ...room, projectId: "prj_1" }, own];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe("thr_1"));
  });

  it("leaves the project of the next thread alone when a room opens", async () => {
    daemon.answers["threads.list"] = () => [own, room];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe("thr_1"));
    store.openDen();
    expect(store.getState()).toMatchObject({ den: true, activeThreadId: null });
    await store.selectThread("thr_b");
    expect(store.getState()).toMatchObject({ den: false, activeThreadId: "thr_b", activeProjectId: "prj_1" });
    store.openDen();
    store.startNewThread();
    expect(store.getState()).toMatchObject({ den: false, activeThreadId: null, activeProjectId: "prj_1" });
  });

  it("keeps the model picked for a Baku out of the next thread", async () => {
    daemon.answers["threads.list"] = () => [own, room];
    daemon.answers["threads.update"] = (patch) => ({ ...room, ...patch });
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().threads).toHaveLength(2));
    const before = store.getState().draft;
    await store.selectThread("thr_b");
    await store.setSelection({ providerId: "codex", model: "gpt" });
    await store.setEffort("low");
    expect(store.getState().draft).toMatchObject({ providerId: before.providerId, model: before.model, effort: before.effort });
  });
});

describe("Going back on a phone", () => {
  const threads = [{ id: "thr_1" }, { id: "thr_2", parentThreadId: "thr_1" }, { id: "thr_3" }, { id: "thr_b", bakuId: "baku_1" }].map((t) => ({ projectId: "prj_1", status: "idle", archivedAt: null, ...t }));

  it("leads to what the thread was opened from, then to the list", async () => {
    daemon.answers["threads.list"] = () => threads;
    daemon.answers["compare.list"] = () => [{ id: "cmp_1", projectId: "prj_1", threadIds: ["thr_3"] }];
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().comparisons).toHaveLength(1));
    const list = { phoneList: true, den: false, activeThreadId: null, activeComparisonId: null };
    store.goBack();
    expect(store.getState()).toMatchObject(list);

    store.openDen();
    await store.selectThread("thr_b");
    store.goBack();
    expect(store.getState()).toMatchObject({ den: true, activeThreadId: null });
    store.goBack();
    expect(store.getState()).toMatchObject(list);

    await store.selectComparison("cmp_1");
    await store.selectThread("thr_3");
    store.goBack();
    expect(store.getState()).toMatchObject({ activeComparisonId: "cmp_1", activeThreadId: null });
    store.goBack();
    expect(store.getState()).toMatchObject(list);

    await store.selectThread("thr_1");
    await store.selectThread("thr_2");
    // Opened again where it is, from a notification.
    await store.selectThread("thr_2");
    store.goBack();
    expect(store.getState()).toMatchObject({ phoneList: false, activeThreadId: "thr_1" });
    store.goBack();
    expect(store.getState()).toMatchObject(list);
  });
});

describe("Sidebar", () => {
  const thread = (id: string, more: Partial<Thread> = {}) => ({ id, projectId: "prj_1", title: id, status: "idle", archivedAt: null, parentThreadId: null, bakuId: null, updatedAt: 1, ...more }) as Thread;

  /** A daemon that archives and reopens like the real one, which tells it in its answer. */
  async function withThreads(...threads: Thread[]) {
    daemon.answers["threads.list"] = () => threads;
    const settled: unknown[] = [];
    daemon.answers["threads.settle"] = (p) => {
      settled.push(p.threadId);
      return { ...threads.find((t) => t.id === p.threadId)!, archivedAt: 5 };
    };
    daemon.answers["threads.update"] = (p) => threads.find((t) => t.id === p.threadId);
    const { store, connect } = await startFresh();
    await connect();
    await vi.waitFor(() => expect(store.getState().activeThreadId).toBe(threads[0]!.id));
    const archive = await import("./archive.ts");
    const archived = () => store.getState().threads.flatMap((t) => (t.archivedAt ? [t.id] : []));
    return { store, archive, settled, archived };
  }

  it("opens the latest thread at startup, whatever its project, and keeps that project for the next one", async () => {
    const { store } = await withThreads(thread("thr_far", { projectId: "prj_2" }), thread("thr_1"));
    store.startNewThread();
    expect(store.getState()).toMatchObject({ activeThreadId: null, activeProjectId: "prj_2" });
  });

  it("archives a thread with the ones it started, and puts it all back", async () => {
    const { store, archive, settled, archived } = await withThreads(thread("root"), thread("sub", { parentThreadId: "root" }), thread("other"));
    await archive.archiveThread(store.getState().threads[0]!);
    expect(settled).toEqual(["sub", "root"]);
    expect(archived()).toEqual(["root", "sub"]);
    // Its place is empty: the new thread screen, still in its project.
    expect(store.getState()).toMatchObject({ activeThreadId: null, activeProjectId: "prj_1", justArchived: { title: "root" } });
    await archive.undoArchive();
    expect(archived()).toEqual([]);
    expect(store.getState()).toMatchObject({ activeThreadId: "root", justArchived: null });
  });

  it("goes back to the thread that started the archived one, and leaves another screen alone", async () => {
    const { store, archive } = await withThreads(thread("sub", { parentThreadId: "root" }), thread("root"), thread("other"));
    await archive.archiveThread(store.getState().threads[0]!);
    expect(store.getState().activeThreadId).toBe("root");
    await archive.archiveThread(store.getState().threads.find((t) => t.id === "other")!);
    await archive.undoArchive();
    expect(store.getState().activeThreadId).toBe("root");
  });

  it("stops an agent at work only when asked twice from the keyboard", async () => {
    const { store, archive, settled } = await withThreads(thread("root", { status: "running" }));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      archive.archiveOnScreen();
      expect(store.getState().notice?.text).toContain("again");
      archive.archiveOnScreen();
      expect(settled).toEqual([]);
      vi.advanceTimersByTime(1000);
      archive.archiveOnScreen();
      await vi.waitFor(() => expect(settled).toEqual(["root"]));
      expect(store.getState().notice).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not use a thread's confirmation to archive its entire comparison", async () => {
    const { store, archive } = await withThreads(thread("a", { status: "running" }), thread("b"));
    const settle = vi.fn(() => ({ left: [] }));
    daemon.answers["compare.settle"] = settle;
    const comparison = { id: "cmp_1", projectId: "prj_1", title: "Test", threadIds: ["a", "b"] } as Comparison;
    daemon.emit!({ type: "compare.updated", comparison });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      archive.archiveOnScreen();
      await store.selectComparison(comparison.id);
      vi.advanceTimersByTime(1000);
      archive.archiveOnScreen();
      expect(settle).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      archive.archiveOnScreen();
      expect(settle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires another confirmation after the archive notice was dismissed", async () => {
    const { store, archive, settled } = await withThreads(thread("a", { status: "running" }));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      archive.archiveOnScreen();
      store.dismissNotice();
      vi.advanceTimersByTime(1000);
      archive.archiveOnScreen();
      await Promise.resolve();
      expect(settled).toEqual([]);
      expect(store.getState().notice?.text).toContain("again");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["project", "draft"])("finishes an undo without taking over a new %s", async (change) => {
    const original = thread("a");
    const { store, archive, archived } = await withThreads(original);
    await archive.archiveThread(original);
    let finish!: (result: Thread) => void;
    daemon.answers["threads.update"] = () => new Promise<Thread>((resolve) => (finish = resolve));
    const undo = archive.undoArchive();
    if (change === "project") store.startScratchThread();
    else store.setComposerDraft(store.NEW_DRAFT, { text: "Something else" });
    finish(original);
    await undo;
    expect(archived()).toEqual([]);
    expect(store.getState().activeThreadId).toBeNull();
    if (change === "project") expect(store.getState().activeProjectId).toBe(store.NO_PROJECT);
    else expect(store.getState().drafts[store.NEW_DRAFT]?.text).toBe("Something else");
  });

  it("says what the deleted threads leave on the disk, until a click", async () => {
    const { store } = await withThreads(thread("gone"), thread("kept"), thread("last"));
    daemon.answers["threads.delete"] = ({ threadId }) => ({ ok: true, ...(threadId === "kept" && { left: ["/w/kept", "yume/kept"] }) });
    await store.deleteThreads(["gone"]);
    expect(store.getState().notice).toBeNull();
    await store.deleteThreads(["kept", "last"]);
    expect(store.getState().notice).toEqual({ text: expect.stringContaining("/w/kept, yume/kept"), stays: true });
  });

  it("says both what stays on the disk and why the next thread could not be deleted", async () => {
    const { store } = await withThreads(thread("kept"), thread("busy"), thread("last"));
    const asked: unknown[] = [];
    daemon.answers["threads.delete"] = ({ threadId }) => {
      asked.push(threadId);
      if (threadId === "busy") throw new Error("A program still uses the files of this thread");
      return { ok: true, left: ["/w/kept"] };
    };
    store.attempt(store.deleteThreads(["kept", "busy", "last"]));
    await vi.waitFor(() => expect(store.getState().notice).not.toBeNull());
    expect(store.getState().notice).toEqual({ text: expect.stringMatching(/\/w\/kept[^]*\n\nA program still uses the files of this thread$/), stays: true });
    expect(asked).toEqual(["kept", "busy"]);

    store.dismissNotice();
    store.attempt(store.deleteThreads(["busy"]));
    await vi.waitFor(() => expect(store.getState().notice).toEqual({ text: "A program still uses the files of this thread", stays: false }));
  });

  it("closes the project picker with the thread it was opened for", async () => {
    const { store } = await withThreads(thread("root"));
    store.openProjectPicker("add");
    expect(store.getState()).toMatchObject({ activeThreadId: null, projectPicker: "add" });
    store.selectProject("prj_1");
    expect(store.getState().projectPicker).toBeNull();
  });
});
