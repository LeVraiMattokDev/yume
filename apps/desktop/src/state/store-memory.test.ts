import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Comparison, DaemonEvent, GitStatus, Message, PendingApproval, Project, QueuedMessage, Thread, TurnUsage } from "@yume/protocol";

type Answer = (params: Record<string, unknown>) => unknown;

const daemon = vi.hoisted(() => ({
  open: null as null | (() => void),
  emit: null as null | ((e: DaemonEvent) => void),
  calls: [] as Array<{ method: string; params: Record<string, unknown> }>,
  approvals: [] as PendingApproval[],
  answers: {} as Record<string, Answer>,
}));

vi.mock("../lib/connection.ts", () => ({
  isTauri: () => false,
  loadSavedConnection: () => null,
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
    connect() {
      daemon.open = () => {
        this.status = { state: "open", daemon: { version: "0.9.0", mode: "local", hostname: "test" } };
        for (const fn of [...this.statusFns]) fn(this.status);
        for (const fn of this.openFns) fn();
      };
    }
    wake() {
      this.connect();
    }
    close() {}
    async call(method: string, params: Record<string, unknown>) {
      daemon.calls.push({ method, params });
      if (daemon.answers[method]) return daemon.answers[method](params);
      if (method === "projects.list") return [project("prj_1"), project("prj_2")];
      if (method === "settings.get") return null;
      if (method === "approvals.list") return daemon.approvals;
      if (method === "projects.git") return { isRepo: true };
      if (method === "threads.messages") return [userMessage(String(params.threadId))];
      if (method === "threads.queue") return [];
      if (method === "threads.subscribe" || method === "threads.unsubscribe") return { ok: true };
      return [];
    }
  },
}));

const project = (id: string): Project => ({
  id,
  name: id,
  path: `/${id}`,
  scratch: false,
  createdAt: 0,
  updatedAt: 0,
});

const thread = (id: string, more: Partial<Thread> = {}): Thread =>
  ({
    id,
    projectId: "prj_1",
    title: id,
    status: "idle",
    archivedAt: null,
    parentThreadId: null,
    bakuId: null,
    updatedAt: 1,
    createdAt: 1,
    providerId: "claude-code",
    model: null,
    mode: "approval-required",
    effort: null,
    worktree: null,
    ...more,
  }) as Thread;

const userMessage = (threadId: string): Message =>
  ({
    id: `msg_${threadId}`,
    threadId,
    turnId: `trn_${threadId}`,
    role: "user",
    state: "complete",
    parts: [{ kind: "text", text: `hello ${threadId}` }],
    createdAt: 1,
    updatedAt: 1,
  }) as Message;

const gitStatus = (branch: string): GitStatus => ({
  isRepo: true,
  branch,
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [],
  at: 1,
});

const usageSample: TurnUsage = { inputTokens: 10, outputTokens: 20 };

const queuedItem = (threadId: string): QueuedMessage => ({
  id: `que_${threadId}`,
  threadId,
  turnId: `trn_${threadId}`,
  text: "queued",
  attachments: [],
  createdAt: 1,
});

async function start(threads: Thread[], comparisons: Comparison[] = []) {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  });
  vi.resetModules();
  daemon.answers["threads.list"] = () => threads;
  daemon.answers["compare.list"] = () => comparisons;
  const store = await import("./store.ts");
  const booted = store.boot();
  await vi.waitFor(() => expect(daemon.open).not.toBeNull());
  daemon.open!();
  await booted;
  await vi.waitFor(() => expect(store.getState().boot).toBe("ready"));
  return store;
}

function seedPerThreadState(store: typeof import("./store.ts"), threadId: string) {
  store.set((s) => ({
    messages: { ...s.messages, [threadId]: [userMessage(threadId)] },
    queues: { ...s.queues, [threadId]: [queuedItem(threadId)] },
    git: { ...s.git, [threadId]: gitStatus("main") },
    gitErrors: { ...s.gitErrors, [threadId]: "git failed" },
    diffFile: { ...s.diffFile, [threadId]: { path: "a.ts", committed: false } },
    turnErrors: { ...s.turnErrors, [threadId]: "turn failed" },
    loadErrors: { ...s.loadErrors, [threadId]: "load failed" },
    lastUsage: { ...s.lastUsage, [threadId]: usageSample },
    sending: { ...s.sending, [threadId]: "sending" },
    sendErrors: { ...s.sendErrors, [threadId]: "send failed" },
  }));
}

function expectNoThreadEntries(store: typeof import("./store.ts"), threadId: string) {
  const s = store.getState();
  expect(threadId in s.messages).toBe(false);
  expect(threadId in s.queues).toBe(false);
  expect(threadId in s.git).toBe(false);
  expect(threadId in s.gitErrors).toBe(false);
  expect(threadId in s.diffFile).toBe(false);
  expect(threadId in s.turnErrors).toBe(false);
  expect(threadId in s.loadErrors).toBe(false);
  expect(threadId in s.lastUsage).toBe(false);
  expect(threadId in s.sending).toBe(false);
  expect(threadId in s.sendErrors).toBe(false);
}

beforeEach(() => {
  daemon.open = null;
  daemon.emit = null;
  daemon.calls = [];
  daemon.approvals = [];
  daemon.answers = {};
});

describe("Per-thread state cleanup", () => {
  it("discards slow history and Git reads when their thread is deleted", async () => {
    const store = await start([thread("thr_1"), thread("thr_2")]);
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    daemon.answers["threads.messages"] = () => wait.then(() => [userMessage("thr_2")]);
    daemon.answers["threads.queue"] = () => wait.then(() => [queuedItem("thr_2")]);
    daemon.answers["git.status"] = () => wait.then(() => gitStatus("main"));
    const reading = store.selectThread("thr_2");
    await vi.waitFor(() => expect(daemon.calls).toContainEqual({ method: "threads.messages", params: { threadId: "thr_2" } }));
    daemon.emit!({ type: "thread.deleted", threadId: "thr_2", projectId: "prj_1" });
    finish();
    await reading;
    expectNoThreadEntries(store, "thr_2");
    expect(daemon.calls).toContainEqual({ method: "threads.unsubscribe", params: { threadId: "thr_2" } });
  });

  it("does not restore a removed project or its thread errors after a delayed response", async () => {
    const store = await start([thread("thr_1"), thread("thr_2", { projectId: "prj_2" })]);
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    daemon.answers["projects.git"] = () => wait.then(() => ({ isRepo: true }));
    daemon.answers["threads.subscribe"] = () => wait.then(() => { throw new Error("Gone"); });
    const projectRead = store.checkProjectGit("prj_2");
    const opening = store.selectThread("thr_2");
    daemon.emit!({ type: "project.deleted", projectId: "prj_2" });
    finish();
    await Promise.all([projectRead, opening]);
    expectNoThreadEntries(store, "thr_2");
    expect(store.getState().projectGit.prj_2).toBeUndefined();
  });

  it("clears all per-thread maps on thread.deleted and leaves other threads intact", async () => {
    const store = await start([thread("thr_1"), thread("thr_2")]);
    seedPerThreadState(store, "thr_1");
    seedPerThreadState(store, "thr_2");
    store.setComposerDraft("thr_1", { text: "draft 1" });
    store.setComposerDraft("thr_2", { text: "draft 2" });

    daemon.emit!({ type: "thread.deleted", threadId: "thr_1", projectId: "prj_1" });

    expectNoThreadEntries(store, "thr_1");
    const s = store.getState();
    expect(s.threads.map((t) => t.id)).toEqual(["thr_2"]);
    expect(s.drafts.thr_1).toBeUndefined();
    expect(s.drafts.thr_2?.text).toBe("draft 2");
    expect(s.messages.thr_2).toHaveLength(1);
    expect(s.queues.thr_2).toHaveLength(1);
    expect(s.git.thr_2?.branch).toBe("main");
    expect(s.gitErrors.thr_2).toBe("git failed");
    expect(s.diffFile.thr_2).toEqual({ path: "a.ts", committed: false });
    expect(s.turnErrors.thr_2).toBe("turn failed");
    expect(s.loadErrors.thr_2).toBe("load failed");
    expect(s.lastUsage.thr_2).toEqual(usageSample);
    expect(s.sending.thr_2).toBe("sending");
    expect(s.sendErrors.thr_2).toBe("send failed");
  });

  it("clears per-thread maps, drafts, and projectGit on project.deleted", async () => {
    const store = await start([
      thread("thr_1", { projectId: "prj_1" }),
      thread("thr_2", { projectId: "prj_1" }),
      thread("thr_3", { projectId: "prj_2" }),
    ]);
    await store.checkProjectGit("prj_1");
    await store.checkProjectGit("prj_2");
    seedPerThreadState(store, "thr_1");
    seedPerThreadState(store, "thr_2");
    seedPerThreadState(store, "thr_3");
    store.setComposerDraft("thr_1", { text: "draft 1" });
    store.setComposerDraft("thr_2", { text: "draft 2" });
    store.setComposerDraft("thr_3", { text: "draft 3" });

    daemon.emit!({ type: "project.deleted", projectId: "prj_1" });

    expectNoThreadEntries(store, "thr_1");
    expectNoThreadEntries(store, "thr_2");
    const s = store.getState();
    expect("prj_1" in s.projectGit).toBe(false);
    expect(s.projectGit.prj_2).toBe(true);
    expect("thr_1" in s.drafts).toBe(false);
    expect("thr_2" in s.drafts).toBe(false);
    expect(s.drafts.thr_3?.text).toBe("draft 3");
    expect(s.threads.map((t) => t.id)).toEqual(["thr_3"]);
    expect(s.messages.thr_3).toHaveLength(1);
    expect(s.git.thr_3?.branch).toBe("main");
  });
});

describe("Overlapping thread loads", () => {
  it("waits for the subscription before reading a thread opened twice", async () => {
    const store = await start([thread("thr_1"), thread("thr_2")]);
    let finish!: () => void;
    daemon.answers["threads.subscribe"] = () => new Promise<void>((resolve) => (finish = resolve));
    const first = store.selectThread("thr_2");
    const second = store.selectThread("thr_2");
    const reads = () => daemon.calls.filter((c) => c.params.threadId === "thr_2" && c.method === "threads.messages");
    expect(reads()).toHaveLength(0);
    finish();
    await Promise.all([first, second]);
    expect(reads()).toHaveLength(1);
    expect(store.getState().messages.thr_2).toEqual([userMessage("thr_2")]);
  });

  it("does not overwrite a newer history or queue when an older read finishes", async () => {
    const store = await start([thread("thr_1")]);
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    const history = vi.fn(() => wait.then(() => []));
    daemon.answers["threads.messages"] = history;
    daemon.answers["threads.queue"] = () => wait.then(() => []);
    const first = store.loadThread("thr_1");
    await vi.waitFor(() => expect(history).toHaveBeenCalled());
    daemon.answers["threads.messages"] = () => [userMessage("thr_1")];
    daemon.answers["threads.queue"] = () => [queuedItem("thr_1")];
    await store.loadThread("thr_1");
    finish();
    await first;
    expect(store.getState().messages.thr_1).toEqual([userMessage("thr_1")]);
    expect(store.getState().queues.thr_1).toEqual([queuedItem("thr_1")]);
  });

  it("keeps a previous turn's failure out of a running turn", async () => {
    const store = await start([thread("thr_1"), thread("thr_2", { status: "error" })]);
    let finish!: () => void;
    daemon.answers["threads.failure"] = () => new Promise((resolve) => (finish = () => resolve({ error: "Previous turn" })));
    const reading = store.selectThread("thr_2");
    await vi.waitFor(() => expect(finish).toBeDefined());
    daemon.emit!({ type: "thread.updated", thread: thread("thr_2", { status: "running" }) });
    daemon.emit!({ type: "turn.started", threadId: "thr_2", turnId: "turn_2", at: 2 });
    finish();
    await reading;
    expect(store.getState().turnErrors.thr_2).toBeUndefined();
  });
});

describe("LRU cache eviction and unsubscribe", () => {
  const unsubscribed = () => daemon.calls.filter((c) => c.method === "threads.unsubscribe").map((c) => c.params.threadId);
  const subscribedIds = () => daemon.calls.filter((c) => c.method === "threads.subscribe").map((c) => c.params.threadId);

  it("evicts oldest inactive threads past 16 and unsubscribes them from the daemon", async () => {
    const threads = Array.from({ length: 19 }, (_, i) => thread(`thr_${i + 1}`));
    const store = await start(threads);

    // Clear initial auto-open calls and load 1..18 in order.
    for (let i = 1; i <= 18; i++) {
      await store.selectThread(`thr_${i}`);
      store.set((s) => ({
        git: { ...s.git, [`thr_${i}`]: gitStatus(`b_${i}`) },
        gitErrors: { ...s.gitErrors, [`thr_${i}`]: `ge_${i}` },
        diffFile: { ...s.diffFile, [`thr_${i}`]: { path: `f_${i}.ts`, committed: false } },
        loadErrors: { ...s.loadErrors, [`thr_${i}`]: `le_${i}` },
        turnErrors: { ...s.turnErrors, [`thr_${i}`]: `te_${i}` },
        lastUsage: { ...s.lastUsage, [`thr_${i}`]: usageSample },
      }));
    }

    const s = store.getState();
    expect(Object.keys(s.messages)).toHaveLength(16);
    for (const evicted of ["thr_1", "thr_2"]) {
      expect(evicted in s.messages).toBe(false);
      expect(evicted in s.git).toBe(false);
      expect(evicted in s.gitErrors).toBe(false);
      expect(evicted in s.diffFile).toBe(false);
      expect(evicted in s.loadErrors).toBe(false);
      expect(evicted in s.turnErrors).toBe(false);
      expect(evicted in s.lastUsage).toBe(false);
    }
    expect(unsubscribed()).toEqual(["thr_1", "thr_2"]);
    expect("thr_3" in s.messages).toBe(true);
    expect("thr_18" in s.messages).toBe(true);

    // Re-selecting an evicted thread re-subscribes and reloads it, evicting thr_3.
    const subsBefore = subscribedIds().length;
    await store.selectThread("thr_1");
    expect(subscribedIds().slice(subsBefore)).toEqual(["thr_1"]);
    expect("thr_1" in store.getState().messages).toBe(true);
    expect("thr_3" in store.getState().messages).toBe(false);
    expect(unsubscribed()).toEqual(["thr_1", "thr_2", "thr_3"]);
  });

  it("refreshes LRU recency when re-selecting an older cached thread", async () => {
    const threads = Array.from({ length: 18 }, (_, i) => thread(`thr_${i + 1}`));
    const store = await start(threads);

    for (let i = 1; i <= 16; i++) {
      await store.selectThread(`thr_${i}`);
    }
    // Touch thr_1 so thr_2 becomes the oldest.
    await store.selectThread("thr_1");
    await store.selectThread("thr_17");

    const s = store.getState();
    expect("thr_1" in s.messages).toBe(true);
    expect("thr_2" in s.messages).toBe(false);
    expect(unsubscribed()).toEqual(["thr_2"]);
  });

  it("never evicts active, running, compacting, comparison, approval-waiting, or Baku threads", async () => {
    const approval: PendingApproval = {
      threadId: "thr_approval",
      turnId: "trn_1",
      requestId: "req_1",
      toolName: "Bash",
      title: "Run tests",
      createdAt: 1,
    };
    daemon.approvals = [approval];

    const specialThreads = [
      thread("thr_running", { status: "running" }),
      thread("thr_compacting", { status: "compacting" }),
      thread("thr_baku", { bakuId: "baku_1" }),
      thread("thr_approval"),
      thread("thr_cmp_a"),
      thread("thr_cmp_b"),
    ];
    const normalThreads = Array.from({ length: 15 }, (_, i) => thread(`thr_norm_${i + 1}`));
    const comparison: Comparison = {
      id: "cmp_1",
      projectId: "prj_1",
      title: "Compare",
      threadIds: ["thr_cmp_a", "thr_cmp_b"],
      keptThreadId: null,
      createdAt: 1,
    } as Comparison;

    const store = await start([...specialThreads, ...normalThreads], [comparison]);

    // Load all special threads first so they sit at the oldest positions in LRU.
    for (const id of ["thr_running", "thr_compacting", "thr_baku", "thr_approval"]) {
      await store.selectThread(id);
    }
    await store.selectComparison("cmp_1");

    // Now load enough normal threads while keeping cmp_1 active by using loadThread directly.
    for (let i = 1; i <= 15; i++) {
      await store.loadThread(`thr_norm_${i}`);
    }

    const s = store.getState();
    for (const pinned of ["thr_running", "thr_compacting", "thr_baku", "thr_approval", "thr_cmp_a", "thr_cmp_b"]) {
      expect(pinned in s.messages, `expected ${pinned} to stay cached`).toBe(true);
    }
    // Total cached is 16: 6 pinned + 10 newest normal threads; oldest 5 normal threads evicted.
    expect(Object.keys(s.messages)).toHaveLength(16);
    expect(unsubscribed()).toEqual(["thr_norm_1", "thr_norm_2", "thr_norm_3", "thr_norm_4", "thr_norm_5"]);
    for (let i = 6; i <= 15; i++) {
      expect(`thr_norm_${i}` in s.messages).toBe(true);
    }
  });
});
