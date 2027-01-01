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
import { forgetJson, forgetToken, readJson, readToken, writeDrafts, writeJson, writeToken } from "../lib/storage.ts";
import { SKIES, type Theme } from "../ui/palette.ts";
import { combinedText, confirmedDraft, NEW_DRAFT, NO_DRAFT, readDraft, sameContent, savedDraft, type Content, type Draft, type Receipt } from "./drafts.ts";
export { NEW_DRAFT, NO_DRAFT, type Draft, type Picture } from "./drafts.ts";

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
  /** Threads whose sub-agents are folded away in the list. */
  foldedThreads: string[];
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
  foldedThreads: [],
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
let checkTimer: ReturnType<typeof setInterval> | undefined;
let phoneListener: ReturnType<typeof Phone.addEventListener> | undefined;
let background = Phone.currentState === "background";

export async function boot() {
  // The phone may lock before storage or the keychain answers, when there is no client to pause yet.
  phoneListener?.remove();
  clearInterval(checkTimer);
  background = Phone.currentState === "background";
  phoneListener = Phone.addEventListener("change", (now) => {
    // "inactive" is a glance at the notifications or a call: the connection stays.
    if (now === "active") {
      background = false;
      client?.resume();
      // Another request may have kept the socket open while a send timed out.
      checkDrafts();
      clearSeenReply();
    } else if (now === "background") {
      background = true;
      if (savingDrafts !== undefined) saveDrafts();
      client?.pause();
    }
  });
  const [saved, computerId, theme, groupByProject, notify, texts] = await Promise.all([
    readJson<unknown>("computers", []),
    readJson<string | null>("computer", null),
    readJson<Theme>("theme", "auto"),
    readJson<unknown>("groupByProject", false),
    readJson<NotifyChoices>("notify", state.notify),
    readJson<unknown>("drafts", {}),
  ]);
  const computers = savedComputers(saved, typeof __DEV__ !== "undefined" && __DEV__);
  set({
    computers,
    computerId: null,
    drafts: {},
    theme: theme !== "auto" && SKIES.includes(theme) ? theme : "auto",
    groupByProject: groupByProject === true,
    notify: {
      approvals: typeof notify?.approvals === "boolean" ? notify.approvals : state.notify.approvals,
      finished: typeof notify?.finished === "boolean" ? notify.finished : state.notify.finished,
    },
  });
  restoreDrafts(texts, computerId);
  const first = computers.find((c) => c.id === computerId) ?? computers[0];
  if (first) await switchComputer(first.id);
  set({ ready: true });
  checkTimer = setInterval(() => client?.check(), CHECK_MS);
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
  if (savingDrafts !== undefined) saveDrafts();
  if (state.computerId) awayDrafts.set(state.computerId, state.drafts);
  const drafts = awayDrafts.get(id) ?? {};
  awayDrafts.delete(id);
  leaveComputer();
  const picked = selection;
  set({ ...EMPTY, computerId: id, drafts, connection: { state: "connecting" } });
  writeJson("computer", id);
  const [token, marks, folded] = await Promise.all([readToken(id), readJson<ThreadMarks | null>(marksKey(id), null), readJson<unknown>(foldsKey(id), null)]);
  // The user may even have switched away and back while the keychain answered.
  if (picked !== selection) return;
  // A backup restored on another phone has the list, not the keys.
  if (!token) return set({ connection: { state: "refused" } });

  set({ pinnedThreads: savedIds(marks?.pinnedThreads), unread: savedIds(marks?.unread), foldedThreads: savedIds(folded) });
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
  if (background || Phone.currentState === "background") next.pause();
  else next.connect();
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
  const forgotten = Promise.all([forgetJson(marksKey(id)), forgetJson(foldsKey(id))]);
  awayDrafts.delete(id);
  saveDrafts();
  if (id === state.computerId) {
    leaveComputer();
    set({ ...EMPTY, computerId: null, drafts: {} });
    if (state.computers[0]) await switchComputer(state.computers[0].id);
  }
  await forgotten;
}

function saveComputers(computers: Computer[]) {
  set({ computers });
  writeJson("computers", computers);
}

export function retryConnection() {
  if (!background) client?.resume();
}

/** A push can outlive a pairing. Only its own computer can identify the thread. */
export function followNotification(computerId: unknown, threadId: unknown, showList: () => void, showThread: (id: string) => void) {
  if (typeof threadId !== "string" || !threadId || typeof computerId !== "string" || !state.computers.some((c) => c.id === computerId)) return;
  if (computerId !== state.computerId) {
    showList();
    void switchComputer(computerId);
  }
  const picked = selection;
  const check = () => {
    if (selection !== picked || state.computerId !== computerId || !state.computers.some((c) => c.id === computerId)) return stop();
    const status = state.connection.state;
    if (status === "connecting" || status === "paused" || (status === "open" && !state.loaded && !state.listError)) return;
    stop();
    if (status === "open" && state.threads.some((t) => t.id === threadId)) showThread(threadId);
  };
  const stop = subscribe(check);
  check();
  return stop;
}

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
  checkDrafts();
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
  if (state.foldedThreads.some((id) => ids.has(id))) setFolded(state.foldedThreads.filter((id) => !ids.has(id)));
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
const foldsKey = (computerId: string) => `foldedThreads.${computerId}`;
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

/** A fold whose thread is not in the list stays: the list may be missing or partial. Only a deleted thread loses its fold. */
function setFolded(foldedThreads: string[]) {
  // Without a client, the saved folds of this computer are not read yet: they must not be written over.
  if (!state.computerId || !client) return;
  set({ foldedThreads });
  writeJson(foldsKey(state.computerId), foldedThreads);
}

/** Folds the sub-agents of a thread away in the list, or shows them again. */
export const toggleFold = (threadId: string) => setFolded(toggleId(state.foldedThreads, threadId));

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

/** Only the active computer's drafts are visible. Imported threads can have identical ids. */
const awayDrafts = new Map<string, AppState["drafts"]>();
const draftsOf = (id: string) => id === state.computerId ? state.drafts : awayDrafts.get(id);
let unassigned: Record<string, string> = {};
let savingDrafts: ReturnType<typeof setTimeout> | undefined;

const recordOf = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const textEntries = (value: unknown) =>
  Object.entries(recordOf(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1]);

function restoreDrafts(value: unknown, previous: string | null) {
  clearTimeout(savingDrafts);
  savingDrafts = undefined;
  awayDrafts.clear();
  const saved = recordOf(value);
  const scoped = saved.version === 2;
  const byComputer = recordOf(saved.computers);
  const legacy = textEntries(scoped ? saved.unassigned : saved);
  // The flat cache has no ownership information. Never guess between computers, even on a later boot.
  const only = state.computers.length === 1 ? state.computers[0]?.id : undefined;
  const owner = !scoped && only && (!previous || previous === only) ? only : undefined;
  unassigned = owner ? {} : Object.fromEntries(legacy);
  for (const { id } of state.computers) {
    const texts = scoped ? Object.entries(recordOf(byComputer[id])) : owner === id ? legacy : [];
    awayDrafts.set(id, Object.fromEntries(texts.flatMap(([key, text]) => {
      const draft = readDraft(key, text);
      return draft ? [[key, draft]] : [];
    })));
  }
  if (!scoped && legacy.length) saveDrafts();
}

export function setDraft(key: string, patch: Partial<Draft> | ((draft: Draft) => Partial<Draft>), computerId = state.computerId) {
  if (!computerId) return;
  const drafts = draftsOf(computerId);
  if (!drafts) return;
  const draft = drafts[key] ?? NO_DRAFT;
  const change = typeof patch === "function" ? patch(draft) : patch;
  const next = { ...draft, ...change };
  if (!next.pending && !next.text && !next.pictures.length && next.receipt) {
    next.receipt = undefined;
    next.sending = false;
    next.error = undefined;
  }
  const updated = { ...drafts, [key]: next };
  if (computerId === state.computerId) set({ drafts: updated });
  else awayDrafts.set(computerId, updated);
  if (change.sending !== undefined) return saveDrafts();
  clearTimeout(savingDrafts);
  savingDrafts = setTimeout(saveDrafts, 300);
}

/** What is typed outlives the app, once the typing pauses. Pictures are too heavy for that. */
function saveDrafts() {
  clearTimeout(savingDrafts);
  savingDrafts = undefined;
  const computers = state.computers.flatMap(({ id }) => {
    const texts = Object.entries(draftsOf(id) ?? {}).flatMap(([key, draft]) => {
      const saved = draft && savedDraft(key, draft);
      return saved ? [[key, saved]] : [];
    });
    return texts.length ? [[id, Object.fromEntries(texts)]] : [];
  });
  return writeDrafts({ version: 2, computers: Object.fromEntries(computers), unassigned });
}

const attachmentsOf = (draft: Content) => draft.pictures.map(({ name, mime, dataBase64 }) => ({ name, mime, dataBase64 }));

interface DraftSend {
  computerId: string;
  from: DaemonClient | null;
  connection: ConnectionStatus;
  draft: Content;
  receipt?: Receipt;
  saved?: Promise<boolean>;
}

/** Make room for a follow-up even while the computer is still creating a worktree. */
function takeDraft(key: string): DraftSend | undefined {
  const { computerId, connection } = state;
  const before = state.drafts[key];
  if (!computerId || !before || before.sending || (!before.text.trim() && !before.pictures.length)) return;
  const draft = { text: before.text, pictures: before.pictures };
  let receipt: Receipt | undefined;
  if (connection.state === "open" && connection.daemon.sendReceipts) {
    const requestId = before.receipt && sameContent(draft, before.receipt) ? before.receipt.requestId : hex(getRandomBytes(16));
    receipt = { ...draft, requestId };
  }
  const from = client;
  const saved = setDraft(key, { ...NO_DRAFT, sending: true, pending: draft, receipt, error: undefined });
  return { computerId, from, connection, draft, receipt, saved };
}

function restoreDraft(key: string, { computerId, draft }: DraftSend, error: Draft["error"], receipt?: Receipt) {
  const since = draftsOf(computerId)?.[key];
  if (since?.pending !== draft) return;
  setDraft(key, {
    text: combinedText(draft.text, since.text),
    pictures: [...draft.pictures, ...since.pictures],
    sending: false, pending: undefined, receipt, error,
  }, computerId);
  if (receipt && state.computerId === computerId && Phone.currentState !== "background") void checkReceipt(key, receipt);
}

const checking = new WeakMap<Receipt, { connection: ConnectionStatus; result: Promise<boolean> }>();

function checkDrafts() {
  if (state.connection.state !== "open" || !state.connection.daemon.sendReceipts) return;
  for (const [threadId, draft] of Object.entries(state.drafts)) {
    if (draft?.receipt && !draft.pending) void checkReceipt(threadId, draft.receipt);
  }
}

/** True only when the daemon confirmed absence. Checking a receipt never sends a message. */
async function checkReceipt(threadId: string, receipt: Receipt): Promise<boolean> {
  const { connection } = state;
  const from = client;
  if (!from || connection.state !== "open" || !connection.daemon.sendReceipts) return false;
  const previous = checking.get(receipt);
  if (previous?.connection === connection) return previous.result;
  const current = () => client === from && state.connection === connection && state.drafts[threadId]?.receipt === receipt;
  const result = from.call("threads.receipt", { threadId, requestId: receipt.requestId }, 120_000).then((answer) => {
    if (!current()) return false;
    if (answer === null) return true;
    if (answer?.status === "started" || answer?.status === "queued") {
      setDraft(threadId, confirmedDraft(state.drafts[threadId]!, receipt));
    }
    return false;
  }, (error: unknown) => {
    if (current() && !state.drafts[threadId]?.error) setDraft(threadId, { error: errorText(error) });
    return false;
  });
  checking.set(receipt, { connection, result });
  try {
    return await result;
  } finally {
    if (checking.get(receipt)?.result === result) checking.delete(receipt);
  }
}

async function deliver(threadId: string, send: DraftSend, delivery: SendDelivery) {
  const { computerId, from, draft, receipt } = send;
  const release = receipt && from?.holdOpen();
  try {
    // After a crash the phone must know which receipt to look up before offering a retry.
    if (receipt && !(await send.saved)) return restoreDraft(threadId, send, { kind: "storage" });
    if (draftsOf(computerId)?.[threadId]?.pending !== draft) return;
    if (!from || from !== client || send.connection !== state.connection) return restoreDraft(threadId, send, "Connection closed");
    // A confirmation can still settle the original draft while another computer is on screen.
    await from.call("threads.send", {
      threadId, text: draft.text, attachments: attachmentsOf(draft), delivery,
      ...(receipt ? { requestId: receipt.requestId } : {}),
    }, 120_000);
    if (draftsOf(computerId)?.[threadId]?.pending === draft) setDraft(threadId, { sending: false, pending: undefined, receipt: undefined }, computerId);
  } catch (error) {
    const uncertain = !(error instanceof DaemonError) || error.code === "offline" || error.code === "timeout";
    restoreDraft(threadId, send, errorText(error), uncertain ? receipt : undefined);
  } finally {
    release?.();
  }
}

/** Sends what is written in a thread. What could not leave is there again, before what was written since. */
export async function sendDraft(threadId: string, delivery: SendDelivery) {
  const { computerId, connection } = state;
  const before = state.drafts[threadId];
  if (!computerId || !before || before.sending) return;
  if (before.receipt && (connection.state !== "open" || !connection.daemon.sendReceipts)) return;
  const release = before.receipt && client?.holdOpen();
  try {
    if (before.receipt) {
      setDraft(threadId, { sending: true });
      const waiting = state.drafts[threadId];
      const missing = await checkReceipt(threadId, before.receipt);
      const current = draftsOf(computerId)?.[threadId];
      if (current?.receipt !== before.receipt) return;
      setDraft(threadId, { sending: false }, computerId);
      // The tap applied to that exact draft on that connection, never to edits made while waiting.
      if (!missing || current !== waiting || state.connection !== connection) return;
    }
    const send = takeDraft(threadId);
    if (send) await deliver(threadId, send, delivery);
  } finally {
    release?.();
  }
}

/** Creates the thread, which then sends its first message. Null without a thread: the draft says why. */
export async function startThread(): Promise<string | null> {
  const { next } = state;
  if (!next.providerId) return null;
  const send = takeDraft(NEW_DRAFT);
  if (!send) return null;
  const { draft, from } = send;
  const worktree = next.worktree && next.projectId !== null;
  const release = from?.holdOpen();
  try {
    if (from !== client) throw new DaemonError("offline", "Connection closed");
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
    if (from !== client || state.drafts[NEW_DRAFT]?.pending !== draft) throw new DaemonError("offline", "Connection closed");
    set((s) => ({ threads: latestFirst(upsert(s.threads, thread)), drafts: { ...s.drafts, [NEW_DRAFT]: undefined, [thread.id]: s.drafts[NEW_DRAFT] } }));
    // The marker is only useful once it is saved under the actual thread id.
    void deliver(thread.id, { ...send, saved: saveDrafts() }, "auto");
    return thread.id;
  } catch (error) {
    restoreDraft(NEW_DRAFT, send, errorText(error));
    return null;
  } finally {
    // Delivery takes over while the marker and then the message are in flight.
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
