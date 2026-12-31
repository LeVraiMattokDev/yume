import { contenderState } from "@yume/desktop/src/lib/compare.ts";
import { useSyncExternalStore } from "react";
import { AppState as Phone } from "react-native";
import { getRandomBytes } from "expo-crypto";
import {
  applyMessageEvent,
  dropPreviousSuggestion,
  titleFrom,
  type Baku,
  type Comparison,
  type DaemonEvent,
  type ExecutionMode,
  type Message,
  type PendingApproval,
  type Project,
  type ProviderInfo,
  type QueuedMessage,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type SendDelivery,
  type Settings,
  type Thread,
  type ThreadEvent,
} from "@yume/protocol";
import { familyOf, finishedSince, toggleId } from "@yume/desktop/src/lib/sidebar.ts";
import { DaemonClient, DaemonError, giveKeyBack, type ConnectionStatus } from "../lib/client.ts";
import { batcher } from "../lib/batch.ts";
import { mergeAddresses, savedComputers, type Computer, type PairedComputer } from "../lib/pairing.ts";
import { hex } from "../lib/proof.ts";
import { forgetJson, forgetToken, readJson, readToken, writeJson, writeToken } from "../lib/storage.ts";
import { SKIES, type Theme } from "../ui/palette.ts";

export interface Picture {
  uri: string;
  name: string;
  mime: string;
  dataBase64: string;
}

/** A message being written, kept while other screens are open. */
export interface Draft {
  text: string;
  pictures: Picture[];
  /** What was in it is on its way. */
  sending?: boolean;
  /** Keep the original text on disk until the computer confirms delivery. */
  pendingText?: string;
  /** Why it is still here. */
  error?: string;
}

/** How the next thread starts. */
export interface NewThread {
  /** Null: without a project. */
  projectId: string | null;
  providerId: string | null;
  model: string | null;
  effort: string | null;
  mode: ExecutionMode;
  worktree: boolean;
}

export interface NotifyChoices {
  approvals: boolean;
  finished: boolean;
}

interface ThreadMarks {
  pinnedThreads: string[];
  unread: string[];
}

export interface AppState extends ThreadMarks {
  /** False until what was saved is read. */
  ready: boolean;
  computers: Computer[];
  computerId: string | null;
  connection: ConnectionStatus;
  /** The lists below are those of the computer; false until they came once. */
  loaded: boolean;
  listError: string | null;
  projectPicked: boolean;
  projects: Project[];
  /** Latest activity first. */
  threads: Thread[];
  bakus: Baku[];
  comparisons: Comparison[];
  providers: ProviderInfo[];
  settings: Settings | null;
  approvals: PendingApproval[];
  suggestions: Record<string, { messageId: string; text: string } | undefined>;
  messages: Record<string, Message[] | undefined>;
  queues: Record<string, QueuedMessage[] | undefined>;
  loadErrors: Record<string, string | undefined>;
  errors: Record<string, string | undefined>;
  drafts: Record<string, Draft | undefined>;
  next: NewThread;
  theme: Theme;
  groupByProject: boolean;
  notify: NotifyChoices;
  /** Whether this phone can receive them; null until it is known. */
  push: "on" | "local" | "missing" | "blocked" | null;
}

const EMPTY = {
  loaded: false,
  listError: null,
  projectPicked: false,
  projects: [],
  threads: [],
  pinnedThreads: [],
  unread: [],
  bakus: [],
  comparisons: [],
  providers: [],
  settings: null,
  approvals: [],
  suggestions: {},
  messages: {},
  queues: {},
  loadErrors: {},
  errors: {},
  next: { projectId: null, providerId: null, model: null, effort: null, mode: "approval-required", worktree: false },
} satisfies Partial<AppState>;

let state: AppState = {
  ready: false,
  computers: [],
  computerId: null,
  connection: { state: "connecting" },
  theme: "auto",
  groupByProject: false,
  notify: { approvals: true, finished: true },
  push: null,
  drafts: {},
  ...EMPTY,
};

const listeners = new Set<() => void>();

export function set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  for (const listener of listeners) listener();
}

export const getState = () => state;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `selector` gives something that stays the same while nothing changed: a part of the state, not a new object. */
export const useApp = <T,>(selector: (s: AppState) => T): T => useSyncExternalStore(subscribe, () => selector(state));

/* Computers */

let client: DaemonClient | null = null;
let selection = 0;
/** Threads on screen: their messages come live. */
const open = new Map<string, { readers: number; request: number; refreshing?: boolean }>();
/** Only the conversation in front, not the terminal or changes that also subscribe. */
let reading: { id: string } | null = null;
const eventListeners = new Set<(e: DaemonEvent) => void>();

export function onDaemonEvent(listener: (e: DaemonEvent) => void) {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

/** Whether the computer is still there, while the app is on screen. */
const CHECK_MS = 20_000;

export async function boot() {
  const [saved, computerId, theme, groupByProject, notify, texts] = await Promise.all([
    readJson<unknown>("computers", []),
    readJson<string | null>("computer", null),
    readJson<Theme>("theme", "auto"),
    readJson<unknown>("groupByProject", false),
    readJson<NotifyChoices>("notify", state.notify),
    readJson<unknown>("drafts", {}),
  ]);
  const computers = savedComputers(saved, typeof __DEV__ !== "undefined" && __DEV__);
  const drafts = texts && typeof texts === "object" && !Array.isArray(texts) ? Object.entries(texts) : [];
  set({
    computers,
    theme: theme !== "auto" && SKIES.includes(theme) ? theme : "auto",
    groupByProject: groupByProject === true,
    notify: {
      approvals: typeof notify?.approvals === "boolean" ? notify.approvals : state.notify.approvals,
      finished: typeof notify?.finished === "boolean" ? notify.finished : state.notify.finished,
    },
    drafts: Object.fromEntries(drafts.flatMap(([key, text]) => typeof text === "string" && text ? [[key, { ...NO_DRAFT, text }]] : [])),
  });
  const first = computers.find((c) => c.id === computerId) ?? computers[0];
  if (first) await switchComputer(first.id);
  set({ ready: true });

  // "inactive" is a glance at the notifications or a call: the connection stays.
  Phone.addEventListener("change", (now) => {
    if (now === "active") {
      client?.resume();
      clearSeenReply();
    } else if (now === "background") {
      if (savingDrafts !== undefined) saveDrafts();
      client?.pause();
    }
  });
  setInterval(() => client?.check(), CHECK_MS);
}

const nonce = () => hex(getRandomBytes(32));
const targetOf = (computer: Computer, token: string) => ({ urls: computer.addresses.map((a) => a.url), deviceId: computer.deviceId, token });

function leaveComputer() {
  selection++;
  approvalRead = null;
  client?.close();
  client = null;
  open.clear();
  reading = null;
  messageEvents.drop(() => true);
}

/** Shows another computer; the one before is left. */
export async function switchComputer(id: string) {
  const computer = state.computers.find((c) => c.id === id);
  if (!computer) return;
  leaveComputer();
  const picked = selection;
  set({ ...EMPTY, computerId: id, connection: { state: "connecting" } });
  writeJson("computer", id);
  const [token, marks] = await Promise.all([readToken(id), readJson<ThreadMarks | null>(marksKey(id), null)]);
  // The user may even have switched away and back while the keychain answered.
  if (picked !== selection) return;
  // A backup restored on another phone has the list, not the keys.
  if (!token) return set({ connection: { state: "refused" } });

  set({ pinnedThreads: savedIds(marks?.pinnedThreads), unread: savedIds(marks?.unread) });
  const next = new DaemonClient(targetOf(computer, token), { nonce });
  client = next;
  next.onStatus = (connection) => {
    if (client !== next) return;
    set({ connection });
    if (connection.state === "open") load(next, connection.url);
  };
  next.onEvent = (event) => {
    if (client === next) onEvent(event);
  };
  next.connect();
}

/** Keeps a new computer, or the new access to a known one, and goes to it. */
export async function addComputer({ computer, token }: PairedComputer) {
  const before = state.computers.find((c) => c.id === computer.id);
  const oldToken = before && before.deviceId !== computer.deviceId ? await readToken(computer.id) : null;
  await writeToken(computer.id, token);
  const addresses = [...computer.addresses, ...(before?.addresses ?? []).filter((a) => a.url !== computer.addresses[0]?.url)];
  const now = { ...computer, addresses };
  saveComputers([now, ...state.computers.filter((c) => c.id !== computer.id)]);
  await switchComputer(computer.id);
  // Paired again, for its new address: one phone holds one key.
  if (before && oldToken) void giveKeyBack(targetOf({ ...now, deviceId: before.deviceId }, oldToken), { nonce });
}

export async function forgetComputer(id: string) {
  const computer = state.computers.find((c) => c.id === id);
  if (!computer) return;
  // The computer forgets it too when it can be told. Otherwise the key is gone from here anyway.
  if (id === state.computerId) await call("devices.remove", { deviceId: computer.deviceId }, 3000).catch(() => {});
  else {
    const token = await readToken(id);
    if (token) void giveKeyBack(targetOf(computer, token), { nonce });
  }
  await forgetToken(id);
  saveComputers(state.computers.filter((c) => c.id !== id));
  const forgotten = forgetJson(marksKey(id));
  if (id === state.computerId) {
    leaveComputer();
    set({ ...EMPTY, computerId: null });
    if (state.computers[0]) await switchComputer(state.computers[0].id);
  }
  await forgotten;
}

function saveComputers(computers: Computer[]) {
  set({ computers });
  writeJson("computers", computers);
}

export const retryConnection = () => client?.resume();

/** One call to the computer in use. Rejects with a `DaemonError`. */
export async function call<M extends RpcMethod>(method: M, params: RpcParams<M>, timeoutMs?: number): Promise<RpcResult<M>> {
  const from = client;
  if (!from) throw new DaemonError("offline", "Not connected");
  const result = await from.call(method, params, timeoutMs);
  if (from !== client) throw new DaemonError("offline", "Connection closed");
  return result;
}

export const isOffline = (error: unknown) => error instanceof DaemonError && error.code === "offline";
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

let threadRequest = 0;
let providerRequest = 0;
let addressRequest = 0;
let settingsReady = Promise.resolve();

async function loadThreads(from: DaemonClient) {
  const request = ++threadRequest;
  const connection = state.connection;
  const current = () => client === from && state.connection === connection && request === threadRequest;
  set({ listError: null });
  try {
    const threads = await from.call("threads.list", { includeArchived: true });
    if (current()) set((s) => ({
      threads, suggestions: {}, loaded: true,
      ...updatedMarks(threads, true),
      ...(!s.loaded && !s.projectPicked ? { next: { ...s.next, projectId: defaultProject(s.projects, threads) } } : {}),
    }));
  } catch (error) {
    if (current() && !isOffline(error)) set({ listError: errorText(error) });
  }
}

export function retryThreads() {
  if (client && state.connection.state === "open") void loadThreads(client);
}

let approvalRead: { changed: Set<string>; answered: Set<string> } | null = null;

/** A live update replaces just its thread, even when it clears the last request. */
async function loadApprovals(from: DaemonClient) {
  const { connection } = state;
  const read = { changed: new Set<string>(), answered: new Set<string>() };
  approvalRead = read;
  const list = await from.call("approvals.list", {}).catch(() => null);
  if (approvalRead !== read) return;
  approvalRead = null;
  if (!list || state.connection !== connection) return;
  const latest = state.approvals.filter((a) => read.changed.has(a.threadId));
  const waiting = list.filter((a) => !read.changed.has(a.threadId) && !read.answered.has(a.requestId));
  set({ approvals: [...waiting, ...latest].sort((a, b) => a.createdAt - b.createdAt) });
}

/** Reload on each connection. Apply each list as it arrives so later events win. */
function load(from: DaemonClient, url: string) {
  const { connection, loaded, settings: previousSettings, next } = state;
  const put = (patch: Parameters<typeof set>[0]) => {
    if (client === from && connection === state.connection) set(patch);
  };
  // First of all, before the first event about them.
  for (const threadId of open.keys()) retryThread(threadId);
  void refreshAddresses(from, url);
  void from.call("compare.list", {}).then((comparisons) => put({ comparisons }), () => {});
  // Older daemons may not support Bakus. Keep the rest of the connection usable.
  void from.call("bakus.list", {}).then(({ bakus }) => put({ bakus }), () => {});
  void loadApprovals(from);
  // Whichever arrives second picks the first project, unless the user already did.
  void from.call("projects.list", {}).then((projects) => {
    put((s) => {
      if (!s.loaded || s.projectPicked || (loaded && s.next.projectId)) return { projects };
      return { projects, next: { ...s.next, projectId: defaultProject(projects, s.threads) } };
    });
  }, () => {});
  void loadThreads(from);
  // Only the saved model preference matters to the agent list. Other lists can fail or take their time.
  settingsReady = from.call("settings.get", {}).then((settings) => {
    if (!settings || state.settings !== previousSettings) return;
    put((s) => {
      if (previousSettings) return { settings };
      const effort = s.next.effort === next.effort ? settings.defaultEffort ?? null : s.next.effort;
      const mode = s.next.mode === next.mode ? settings.defaultMode ?? s.next.mode : s.next.mode;
      return { settings, next: { ...s.next, mode, effort } };
    });
  }, () => {});
  refreshProviders();
}

/** Where the computer can be reached from now on. */
async function refreshAddresses(from: DaemonClient, url: string) {
  const request = ++addressRequest;
  const known = await from.call("remote.addresses", {}).catch(() => null);
  const computer = state.computers.find((c) => c.id === state.computerId);
  if (client !== from || request !== addressRequest || !known || !computer) return;
  const addresses = mergeAddresses(url, known, computer.addresses);
  from.setUrls(addresses.map((a) => a.url));
  saveComputers(state.computers.map((c) => (c === computer ? { ...c, addresses } : c)));
}

/** Those of the settings, on the project of the latest thread. */
function defaultProject(projects: Project[], threads: Thread[]) {
  const latest = threads.find((t) => !t.archivedAt && !t.bakuId)?.projectId;
  const project = projects.find((p) => p.id === latest && !p.scratch) ?? projects.find((p) => !p.scratch);
  return project?.id ?? null;
}

/** The next thread keeps its agent as long as it can run, else takes the one of the settings. */
function withProviders({ next, settings }: AppState, providers: ProviderInfo[]): Partial<AppState> {
  // One still being looked for may well be ready.
  const usable = ["ready", "checking"].flatMap((state) => providers.filter((p) => p.enabled && p.availability.state === state));
  if (usable.some((p) => p.id === next.providerId)) return { providers };
  const mobile = settings?.mobileModel;
  const provider = usable.find((p) => p.id === mobile?.providerId) ?? usable.find((p) => p.id === settings?.defaultProviderId) ?? usable[0];
  const preferred = mobile && provider?.id === mobile.providerId ? mobile.model :
    settings && provider?.id === settings.defaultProviderId ? settings.defaultModelId : null;
  return { providers, next: { ...next, providerId: provider?.id ?? null, model: preferred ?? provider?.defaultModel ?? null } };
}

/* Events */

const upsert = <T extends { id: string }>(list: T[], item: T): T[] => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list]);
const latestFirst = (threads: Thread[]) => [...threads].sort((a, b) => b.updatedAt - a.updatedAt);

type MessageEvent = Extract<ThreadEvent, { type: "message.created" | "message.delta" | "message.part" | "message.completed" | "messages.removed" }>;
const messageThread = (e: MessageEvent) => e.type === "message.created" ? e.message.threadId : e.threadId;

/** A reply comes word by word: they are drawn together, a few times per second. */
const messageEvents = batcher<MessageEvent>((events) =>
  set((s) => {
    const messages = { ...s.messages };
    for (const e of events) {
      const threadId = messageThread(e);
      const current = messages[threadId];
      if (current) messages[threadId] = applyMessageEvent(current, e);
    }
    return { messages };
  }),
);

/** A project deletion covers all its threads, with no separate event for each one. */
function forgetThreads(ids: Set<string>) {
  if (!ids.size) return;
  if (reading && ids.has(reading.id)) reading = null;
  for (const threadId of ids) {
    approvalRead?.changed.add(threadId);
    if (open.delete(threadId)) void call("threads.unsubscribe", { threadId }).catch(() => {});
  }
  messageEvents.drop((event) => ids.has(messageThread(event)));
  const omit = <T,>(record: Record<string, T>) => {
    const remaining = { ...record };
    for (const id of ids) delete remaining[id];
    return remaining;
  };
  set((s) => ({
    threads: s.threads.filter((t) => !ids.has(t.id)),
    ...saveMarks(s.pinnedThreads.filter((id) => !ids.has(id)), s.unread.filter((id) => !ids.has(id))),
    approvals: s.approvals.filter((a) => !ids.has(a.threadId)),
    drafts: omit(s.drafts),
    suggestions: omit(s.suggestions),
    messages: omit(s.messages),
    queues: omit(s.queues),
    errors: omit(s.errors),
    loadErrors: omit(s.loadErrors),
  }));
  saveDrafts();
}

function onEvent(e: DaemonEvent) {
  for (const listener of eventListeners) listener(e);
  switch (e.type) {
    case "message.created":
    case "message.delta":
    case "message.part":
    case "message.completed":
    case "messages.removed":
      return messageEvents.push(e);
    case "project.updated":
      return set((s) => ({ projects: upsert(s.projects, e.project) }));
    case "project.deleted":
      forgetThreads(new Set(state.threads.filter((t) => t.projectId === e.projectId).map((t) => t.id)));
      return set((s) => ({
        comparisons: s.comparisons.filter((item) => item.projectId !== e.projectId),
        projects: s.projects.filter((p) => p.id !== e.projectId),
        next: s.next.projectId === e.projectId ? { ...s.next, projectId: null, worktree: false } : s.next,
      }));
    case "compare.updated":
      return set((s) => ({ comparisons: upsert(s.comparisons, e.comparison) }));
    case "compare.deleted":
      return set((s) => ({ comparisons: s.comparisons.filter((item) => item.id !== e.comparisonId) }));
    case "baku.updated":
      return set((s) => ({ bakus: upsert(s.bakus, e.baku) }));
    case "baku.deleted":
      return set((s) => ({ bakus: s.bakus.filter((b) => b.id !== e.bakuId) }));
    case "reply.suggested":
      set((s) => ({ suggestions: { ...s.suggestions, [e.threadId]: { messageId: e.messageId, text: e.text } } }));
      return;
    case "thread.updated":
      return keep(e.thread);
    case "thread.deleted":
      return forgetThreads(new Set([e.threadId]));
    case "thread.queue":
      return set((s) => ({ queues: { ...s.queues, [e.threadId]: e.queue } }));
    case "thread.approvals":
      approvalRead?.changed.add(e.threadId);
      return set((s) => ({ approvals: [...s.approvals.filter((a) => a.threadId !== e.threadId), ...e.approvals].sort((a, b) => a.createdAt - b.createdAt) }));
    case "turn.started":
      return set((s) => ({ suggestions: { ...s.suggestions, [e.threadId]: undefined }, errors: { ...s.errors, [e.threadId]: undefined } }));
    case "turn.failed":
      return set((s) => ({ errors: { ...s.errors, [e.threadId]: e.error } }));
    case "settings.updated":
      set({ settings: e.settings, ...(e.settings.replySuggestions === false ? { suggestions: {} } : {}) });
      return refreshProviders();
    case "providers.changed":
      return refreshProviders();
    case "tunnel.updated":
      if (client && state.connection.state === "open") void refreshAddresses(client, state.connection.url);
      return;
  }
}

function refreshProviders() {
  const request = ++providerRequest;
  const connection = state.connection;
  void Promise.all([call("providers.list", {}), settingsReady]).then(([providers]) => {
    if (request === providerRequest && connection === state.connection) set((s) => withProviders(s, providers));
  }, () => {});
}

/* Threads */

/** Only the stable computer id and thread ids live here, independent of pairing keys and addresses. */
const marksKey = (computerId: string) => `threadMarks.${computerId}`;
const savedIds = (ids: unknown) => Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === "string" && Boolean(id.trim())))] : [];
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

function saveMarks(pinnedThreads: string[], unread: string[]): Partial<ThreadMarks> {
  if (!state.computerId || (sameIds(pinnedThreads, state.pinnedThreads) && sameIds(unread, state.unread))) return {};
  const marks = { pinnedThreads, unread };
  writeJson(marksKey(state.computerId), marks);
  return marks;
}

/** A first list restores saved marks. Later ones can also reveal turns finished during a disconnect. */
function updatedMarks(changed: Thread[], complete = false) {
  const outcomes = state.loaded ? changed.filter((t) => t.status === "idle" || t.status === "error") : [];
  const finished = outcomes.length ? finishedSince(state.threads, outcomes) : [];
  if (!finished.length && !state.pinnedThreads.length && !state.unread.length) return {};
  const byId = new Map(changed.map((t) => [t.id, t]));
  const keep = (id: string, reply: boolean) => {
    const thread = byId.get(id);
    if (!thread) return !complete;
    return thread.archivedAt === null && !thread.bakuId && !(reply && thread.parentThreadId);
  };
  const unread = new Set(state.unread.filter((id) => keep(id, true)));
  const visible = visibleThread();
  for (const id of finished) if (visible !== id && keep(id, true)) unread.add(id);
  return saveMarks(state.pinnedThreads.filter((id) => keep(id, false)), [...unread]);
}

export function togglePin(threadId: string) {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread || thread.bakuId || thread.archivedAt !== null) return;
  set(saveMarks(toggleId(state.pinnedThreads, threadId), state.unread));
}

/** A reconnect leaves the previous messages visible while fetching the ones that arrived offline. */
function visibleThread() {
  if (!reading || state.connection.state !== "open" || Phone.currentState === "background" || open.get(reading.id)?.refreshing) return;
  return reading.id;
}

function clearSeenReply() {
  const threadId = visibleThread();
  if (threadId && state.unread.includes(threadId)) set(saveMarks(state.pinnedThreads, state.unread.filter((id) => id !== threadId)));
}

export function readThread(threadId: string) {
  const screen = { id: threadId };
  reading = screen;
  clearSeenReply();
  return () => {
    if (reading === screen) reading = null;
  };
}

/** Idle alone cannot tell a completed answer from one interrupted by the user. */
export async function readOutcome(thread: Thread) {
  try {
    const messages = await call("threads.messages", { threadId: thread.id });
    return messages.length ? contenderState(thread, messages) : null;
  } catch {
    return null;
  }
}

export function retryThread(threadId: string) {
  const from = client;
  const subscription = open.get(threadId);
  if (!from || !subscription) return;
  const request = ++subscription.request;
  subscription.refreshing = true;
  const active = () => client === from && open.get(threadId) === subscription && subscription.request === request;
  set((s) => ({ loadErrors: { ...s.loadErrors, [threadId]: undefined } }));
  void loadThread(threadId, from, active).catch((error: unknown) => {
    if (!active() || isOffline(error)) return;
    set((s) => ({ loadErrors: { ...s.loadErrors, [threadId]: errorText(error) } }));
  });
}

async function loadThread(threadId: string, from: DaemonClient, active: () => boolean) {
  // Before the messages are read: nothing said in between is lost.
  await from.call("threads.subscribe", { threadId });
  if (!active()) return;
  await Promise.all([
    from.call("threads.messages", { threadId }).then((messages) => {
      if (!active()) return;
      // At once, before the next event: what waited to be drawn is already in there.
      messageEvents.drop((e) => messageThread(e) === threadId);
      open.get(threadId)!.refreshing = false;
      set((s) => ({ messages: { ...s.messages, [threadId]: messages } }));
      if (reading?.id === threadId) clearSeenReply();
    }),
    from.call("threads.queue", { threadId }).then((queue) => active() && set((s) => ({ queues: { ...s.queues, [threadId]: queue } }))),
    from.call("threads.failure", { threadId }).then(({ error }) => active() && set((s) => ({ errors: { ...s.errors, [threadId]: error ?? undefined } })), () => {}),
  ]);
}

/** While a screen shows the thread. Two of them (the thread and its changes) share the subscription. */
export function openThread(threadId: string): () => void {
  // A notification can open the screen before the computer's key has arrived.
  const subscription = open.get(threadId) ?? { readers: 0, request: 0 };
  if (++subscription.readers === 1) {
    open.set(threadId, subscription);
    // Offline: `load` does it once connected.
    retryThread(threadId);
  }
  return () => {
    if (open.get(threadId) !== subscription || --subscription.readers > 0) return;
    open.delete(threadId);
    call("threads.unsubscribe", { threadId }).catch(() => {});
    // Read again next time: it goes on without telling this phone.
    set((s) => ({ messages: { ...s.messages, [threadId]: undefined }, loadErrors: { ...s.loadErrors, [threadId]: undefined } }));
  };
}

export const NEW_DRAFT = "new";
export const NO_DRAFT: Draft = { text: "", pictures: [] };

export function setDraft(key: string, patch: Partial<Draft>) {
  set((s) => ({ drafts: { ...s.drafts, [key]: { ...(s.drafts[key] ?? NO_DRAFT), ...patch } } }));
  if (patch.sending !== undefined) return saveDrafts();
  clearTimeout(savingDrafts);
  savingDrafts = setTimeout(saveDrafts, 300);
}

let savingDrafts: ReturnType<typeof setTimeout> | undefined;

/** What is typed outlives the app, once the typing pauses. Pictures are too heavy for that. */
function saveDrafts() {
  clearTimeout(savingDrafts);
  savingDrafts = undefined;
  const texts = Object.entries(state.drafts).flatMap(([key, draft]) => {
    const text = [draft?.pendingText, draft?.text].filter(Boolean).join("\n\n");
    return text ? [[key, text]] : [];
  });
  writeJson("drafts", Object.fromEntries(texts));
}

const attachmentsOf = (draft: Draft) => draft.pictures.map(({ name, mime, dataBase64 }) => ({ name, mime, dataBase64 }));

/** Make room for a follow-up even while the computer is still creating a worktree. */
function takeDraft(key: string) {
  const draft = state.drafts[key];
  if (!draft || draft.sending || (!draft.text.trim() && !draft.pictures.length)) return;
  setDraft(key, { ...NO_DRAFT, sending: true, pendingText: draft.text, error: undefined });
  return draft;
}

function restoreDraft(key: string, draft: Draft, error: unknown) {
  const since = state.drafts[key];
  if (!since?.sending) return;
  setDraft(key, {
    text: [draft.text, since.text.trim()].filter(Boolean).join("\n\n"),
    pictures: [...draft.pictures, ...since.pictures],
    sending: false, pendingText: undefined, error: errorText(error),
  });
}

async function deliver(threadId: string, draft: Draft, delivery: SendDelivery) {
  try {
    await call("threads.send", { threadId, text: draft.text, attachments: attachmentsOf(draft), delivery }, 120_000);
    if (state.drafts[threadId]?.sending) setDraft(threadId, { sending: false, pendingText: undefined });
  } catch (error) {
    restoreDraft(threadId, draft, error);
  }
}

/** Sends what is written in a thread. What could not leave is there again, before what was written since. */
export async function sendDraft(threadId: string, delivery: SendDelivery) {
  const draft = takeDraft(threadId);
  if (draft) await deliver(threadId, draft, delivery);
}

/** Creates the thread, which then sends its first message. Null without a thread: the draft says why. */
export async function startThread(): Promise<string | null> {
  const { next } = state;
  if (!next.providerId) return null;
  const draft = takeDraft(NEW_DRAFT);
  if (!draft) return null;
  const worktree = next.worktree && next.projectId !== null;
  const release = client?.holdOpen();
  try {
    const thread = await call(
      "threads.create",
      {
        projectId: next.projectId ?? undefined,
        providerId: next.providerId,
        model: next.model,
        effort: next.effort,
        mode: next.mode,
        workspace: worktree ? "worktree" : "root",
        // Names the branch.
        worktreeTitle: worktree ? (titleFrom(draft.text) ?? undefined) : undefined,
      },
      120_000,
    );
    set((s) => ({ threads: latestFirst(upsert(s.threads, thread)), drafts: { ...s.drafts, [NEW_DRAFT]: undefined, [thread.id]: s.drafts[NEW_DRAFT] } }));
    saveDrafts();
    void deliver(thread.id, draft, "auto");
    return thread.id;
  } catch (error) {
    restoreDraft(NEW_DRAFT, draft, error);
    return null;
  } finally {
    // Once sent, the pending request itself keeps the connection open.
    release?.();
  }
}

/** Settings of a thread, or of the next one. */
export async function choose(threadId: string | null, patch: Partial<Pick<NewThread, "providerId" | "model" | "effort" | "mode">>) {
  if (threadId === null) return set((s) => ({ next: { ...s.next, ...patch } }));
  const { providerId, ...rest } = patch;
  keep(await call("threads.update", { threadId, ...rest, ...(providerId ? { providerId } : {}) }));
}

function keep(thread: Thread) {
  set((s) => ({
    threads: latestFirst(upsert(s.threads, thread)),
    ...updatedMarks([thread]),
    ...dropPreviousSuggestion(s, thread),
  }));
}

export const renameThread = async (threadId: string, title: string) => keep(await call("threads.update", { threadId, title }));
export const reopenThread = async (threadId: string) => keep(await call("threads.update", { threadId, archived: false }, 150_000));

/** What leaves the list with a thread: itself and the threads it started. */
export const archivedWith = (thread: Thread) => familyOf(state.threads.filter((t) => !t.archivedAt), thread);

/** Archives a thread with the ones it started, their agents stopped. */
export async function archiveThread(thread: Thread) {
  // The sub-threads first: without their parent they would jump to the top level for an instant.
  for (const { id } of archivedWith(thread).reverse()) keep(await call("threads.settle", { threadId: id, removeWorktree: false }, 60_000));
}

export const deleteThread = (threadId: string) => call("threads.delete", { threadId }, 60_000);

export async function answer(request: PendingApproval, decision: "allow" | "deny", remember = false) {
  await call("approvals.respond", { threadId: request.threadId, requestId: request.requestId, decision, ...(remember ? { remember } : {}) });
  approvalRead?.answered.add(request.requestId);
  set((s) => ({ approvals: s.approvals.filter((a) => a.requestId !== request.requestId) }));
}

/* Preferences */

export function setTheme(theme: Theme) {
  set({ theme });
  writeJson("theme", theme);
}

export function setGroupByProject(groupByProject: boolean) {
  set({ groupByProject });
  writeJson("groupByProject", groupByProject);
}

export function setNotify(notify: NotifyChoices) {
  set({ notify });
  writeJson("notify", notify);
}
