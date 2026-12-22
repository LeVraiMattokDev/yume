import { useEffect, useState, useSyncExternalStore } from "react";
import type { Baku, BakuState, DaemonEvent } from "@yume/protocol";
import { plainText, type TemplateId } from "../lib/baku.ts";
import { notifyAttention } from "../lib/notify.ts";
import { call, getState, onDaemonEvent, openDen, selectThread, startNewThread, useApp } from "./store.ts";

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

export function useBakus<T>(selector: (d: BakuData) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(data),
  );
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
  const open = useApp((s) => s.connection.state === "open");
  const url = useApp((s) => s.target?.url);
  useEffect(() => {
    if (enabled) return () => set({ bakus: null, loadError: null, states: {}, making: null });
    const s = getState();
    if (s.den || s.threads.find((t) => t.id === s.activeThreadId)?.bakuId) startNewThread();
  }, [enabled, url]);
  useEffect(() => {
    if (enabled && open) void loadBakus().catch(() => {});
  }, [enabled, open, url]);
}

/** Reads the list; again when the user asks: it failed, or a browser was installed since. */
export async function loadBakus() {
  try {
    const { bakus, states, browser } = await call("bakus.list", {});
    set({ bakus, browser, states: Object.fromEntries(states.map((s) => [s.bakuId, s])), loadError: null });
  } catch (err) {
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
      const { [e.bakuId]: _, ...states } = data.states;
      return set({ bakus: data.bakus?.filter((b) => b.id !== e.bakuId) ?? null, states });
    }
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
  const attention = { threadId: baku.threadId, title: baku.name, kind: "done", key: `said:${bakuId}:${said.at}` } as const;
  notifyAttention(attention, plainText(said.text), (id) => void selectThread(id));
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
const taken = new Set<string>();

export async function takeMouse(bakuId: string) {
  taken.add(bakuId);
  await call("bakus.hold", { bakuId, holder: "user" }, 60_000);
}

/** Leaving with the mouse in hand would keep the Baku waiting for nothing. */
export function leaveMouse(bakuId: string) {
  if (taken.delete(bakuId) && data.states[bakuId]?.holder === "user") void call("bakus.hold", { bakuId, holder: "baku" }).catch(() => {});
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

const shots = new Map<string, { at: number; image: string | null }>();

/** Last picture of a Baku's screen; undefined while it loads. */
export function useShot(bakuId: string): string | null | undefined {
  const at = useBakus((d) => d.states[bakuId]?.shotAt ?? null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (at === null || shots.get(bakuId)?.at === at) return;
    let live = true;
    call("bakus.shot", { bakuId }).then(
      ({ image }) => {
        shots.set(bakuId, { at, image });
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
