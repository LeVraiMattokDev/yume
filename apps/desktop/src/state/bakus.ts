import { useEffect, useState, useSyncExternalStore } from "react";
import type { Baku, BakuState, DaemonEvent } from "@yume/protocol";
import { getT } from "../i18n/index.ts";
import { plainText, type TemplateId } from "../lib/baku.ts";
import { recipientOf } from "../lib/composer-input.ts";
import type { ConnectionTarget } from "../lib/daemon-client.ts";
import { inProgress, readErrand, type Errand } from "../lib/errand.ts";
import { notifyAttention } from "../lib/notify.ts";
import { call, draftRecipients, getState, loadThread, onDaemonEvent, openDen, recordErrand, saveErrands, selectThread, showThread, startNewThread, useApp, type DraftSender } from "./store.ts";

/** What the app knows of the Bakus, apart from their conversations: those are threads like the others. */
export interface BakuData {
  /** Null until the list is read. */
  bakus: Baku[] | null;
  /** Why the list could not be read. */
  loadError: string | null;
  states: Record<string, BakuState | undefined>;
  /** Browser found on the service's machine ("Google Chrome"); null: none. */
  browser: string | null;
  /** When each Baku was last listened to (remembered on this computer). */
  heardAt: Record<string, number>;
  /** What the room shows beside the conversation. */
  view: RoomView;
  /** The window that makes a new Baku is open, from a template or a blank page. */
  making: TemplateId | "blank" | null;
}

export const ROOM_VIEWS = ["chat", "screen", "routines", "memory", "files", "settings"] as const;
/** "chat" is a view of its own only in a narrow window. */
export type RoomView = (typeof ROOM_VIEWS)[number];

const HEARD_KEY = "yume.bakusHeard";

let data: BakuData = { bakus: null, loadError: null, states: {}, browser: null, heardAt: readHeard(), view: "chat", making: null };
const listeners = new Set<() => void>();

function set(patch: Partial<BakuData>) {
  data = { ...data, ...patch };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useBakus<T>(selector: (d: BakuData) => T): T {
  return useSyncExternalStore(subscribe, () => selector(data));
}

export const getBakus = () => data;

function readHeard(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HEARD_KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Follows the beta setting and the connection. Mounted once, by the app. */
export function useBakuSync() {
  const enabled = useApp((s) => Boolean(s.settings?.bakus));
  const connection = useApp((s) => s.connection);
  const target = useApp((s) => s.target);
  useEffect(() => () => {
    shots.clear();
    taken.clear();
  }, [target]);
  useEffect(() => {
    if (enabled) return () => set({ bakus: null, loadError: null, states: {}, browser: null, making: null });
    const s = getState();
    if (s.den || s.threads.find((t) => t.id === s.activeThreadId)?.bakuId) startNewThread();
  }, [enabled, target]);
  useEffect(() => {
    if (enabled && connection.state === "open") void loadBakus().catch(() => {});
  }, [enabled, connection]);
}

let latestList = 0;

/** Reads the list; again when the user asks: it failed, or a browser was installed since. */
export async function loadBakus() {
  const { connection, settings } = getState();
  const request = ++latestList;
  const current = () => getState().connection === connection && getState().settings?.bakus === settings?.bakus && request === latestList;
  try {
    const { bakus, states, browser } = await call("bakus.list", {});
    if (!current()) return;
    set({ bakus, browser, states: Object.fromEntries(states.map((s) => [s.bakuId, s])), loadError: null });
    // The answers are read from their conversations, which a new connection no longer follows.
    const asked = new Set(Object.values(getState().errands).flatMap((list) => list?.map((e) => e.bakuId)));
    for (const baku of bakus) if (asked.has(baku.id)) void loadThread(baku.threadId);
  } catch (err) {
    if (!current()) return;
    set({ loadError: err instanceof Error ? err.message : String(err) });
    throw err;
  }
}

onDaemonEvent((e: DaemonEvent) => {
  switch (e.type) {
    case "baku.updated": {
      if (!data.bakus) return;
      const known = data.bakus.some((b) => b.id === e.baku.id);
      return set({ bakus: known ? data.bakus.map((b) => (b.id === e.baku.id ? e.baku : b)) : [...data.bakus, e.baku] });
    }
    case "baku.deleted": {
      shots.delete(e.bakuId);
      const { [e.bakuId]: _, ...states } = data.states;
      set({ bakus: data.bakus?.filter((b) => b.id !== e.bakuId) ?? null, states });
      return keepErrands((_, errand) => errand.bakuId !== e.bakuId);
    }
    case "thread.deleted":
      return keepErrands((key) => key !== e.threadId);
    case "baku.state": {
      const before = data.states[e.state.bakuId];
      if (before?.holder === "user" && e.state.holder === "baku") taken.delete(e.state.bakuId);
      set({ states: { ...data.states, [e.state.bakuId]: e.state } });
      if (before && e.state.said && e.state.said.at !== before.said?.at) announce(e.state);
      return;
    }
    default:
  }
});

const inRoom = (baku: Baku) => getState().activeThreadId === baku.threadId;

/** A Baku answered: told with a desktop notification, unless the user is in its room. */
function announce({ bakuId, said }: BakuState) {
  const baku = data.bakus?.find((b) => b.id === bakuId);
  if (!baku || !said) return;
  if (inRoom(baku) && document.hasFocus()) return;
  notifyAttention({ threadId: baku.threadId, title: baku.name, body: plainText(said.text), key: `said:${bakuId}:${said.at}` }, showThread);
}

/** Remembers that what the Baku said was read. */
export function hear(bakuId: string) {
  const at = data.states[bakuId]?.said?.at;
  if (!at || data.heardAt[bakuId] === at) return;
  const alive = new Set(data.bakus?.map((b) => b.id));
  const heardAt = Object.fromEntries(Object.entries({ ...data.heardAt, [bakuId]: at }).filter(([id]) => alive.has(id)));
  try {
    localStorage.setItem(HEARD_KEY, JSON.stringify(heardAt));
  } catch {
    // storage unavailable: it shows as unread again next time
  }
  set({ heardAt });
}

export const isUnheard = (d: BakuData, bakuId: string) => (d.states[bakuId]?.said?.at ?? 0) > (d.heardAt[bakuId] ?? 0);

export function openBaku(baku: Baku, view?: RoomView) {
  if (view) set({ view });
  void selectThread(baku.threadId);
}

export function showView(view: RoomView) {
  set({ view });
}

/** Bakus whose mouse was taken in this window: another window may have the one of the others. */
const taken = new Map<string, ConnectionTarget | null>();

export async function takeMouse(bakuId: string) {
  taken.set(bakuId, getState().target);
  await call("bakus.hold", { bakuId, holder: "user" }, 60_000);
}

/** Leaving with the mouse in hand would keep the Baku waiting for nothing. */
export function leaveMouse(bakuId: string) {
  const target = taken.get(bakuId);
  taken.delete(bakuId);
  if (target === getState().target && data.states[bakuId]?.holder === "user") void call("bakus.hold", { bakuId, holder: "baku" }).catch(() => {});
}

/** Sends the draft `key` to the Baku it starts with. The Baku perches on that composer until its answer is closed. */
export const askBaku = (key: string, baku: Baku): DraftSender => async (message) => {
  // Its conversation is followed from before the message goes: the answer is read there.
  const { connection } = getState();
  await loadThread(baku.threadId);
  if (getState().connection !== connection) throw new Error(getT().connection.disconnected);
  const { errands, messages, queues } = getState();
  const before = errands[key]?.find((e) => e.bakuId === baku.id);
  const busy = before && inProgress(readErrand(before, messages[baku.threadId] ?? [], queues[baku.threadId]));
  const errand = { bakuId: baku.id, turnIds: busy ? before.turnIds : [] };
  const { send } = draftRecipients(message, [baku.threadId], errand);
  const { turnId } = await send(baku.threadId, { text: recipientOf(message.text, [baku])!.rest, files: message.files }, "auto");
  if (getState().connection !== connection) throw new Error(getT().connection.disconnected);
  // An older daemon does not say which turn will answer a message that waits: it is read in the room.
  if (!turnId) return openBaku(baku, "chat");
  recordErrand(key, errand, turnId);
};

export function closeErrand(key: string, bakuId: string) {
  keepErrands((k, errand) => k !== key || errand.bakuId !== bakuId);
}

function keepErrands(keep: (key: string, errand: Errand) => boolean) {
  const kept = Object.entries(getState().errands).map(([key, list = []]) => [key, list.filter((e) => keep(key, e))] as const);
  saveErrands(Object.fromEntries(kept.filter(([, list]) => list.length)));
}

/** The Baku that gets the message of a composer ("@Momo ..."). Its own room has nobody else to write to. */
export function useRecipient(key: string) {
  const text = useApp((s) => s.drafts[key]?.text ?? "");
  const inRoom = useApp((s) => Boolean(s.threads.find((t) => t.id === key)?.bakuId));
  const bakus = useBakus((d) => d.bakus);
  return bakus && !inRoom ? recipientOf(text, bakus) : null;
}

/** Opens the window that makes a new Baku. */
export function makeBaku(from: TemplateId | "blank" = "blank") {
  set({ making: from });
}

export function closeMaker() {
  set({ making: null });
}

/** Deletes a Baku and shows the others. */
export async function deleteBaku(baku: Baku) {
  const here = inRoom(baku);
  await call("bakus.delete", { bakuId: baku.id }, 60_000);
  const { activeThreadId, activeComparisonId } = getState();
  if (here && !activeComparisonId && (!activeThreadId || activeThreadId === baku.threadId)) openDen();
}

const MAX_SHOTS = 24;
const shots = new Map<string, { at: number; image: string | null }>();

/** Last picture of a Baku's screen; undefined while it loads. */
export function useShot(bakuId: string): string | null | undefined {
  const at = useBakus((d) => d.states[bakuId]?.shotAt ?? null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (at === null) return;
    const hit = shots.get(bakuId);
    if (hit?.at === at) {
      shots.delete(bakuId);
      shots.set(bakuId, hit);
      return;
    }
    let live = true;
    call("bakus.shot", { bakuId }).then(
      ({ image }) => {
        shots.delete(bakuId);
        shots.set(bakuId, { at, image });
        if (shots.size > MAX_SHOTS) shots.delete(shots.keys().next().value!);
        if (live) redraw((n) => n + 1);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bakuId, at]);
  return at === null ? null : shots.get(bakuId)?.image;
}
