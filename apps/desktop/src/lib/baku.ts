import type { Baku, BakuLook, BakuState, Thread } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { normalizeUrl } from "./browser-url.ts";
import { withoutUi } from "./chat-ui.ts";
import { hostOf } from "./requests.ts";

export { askOf, interval, moment, siteOf, toolTitle, triggerText, weekdays, type AskKind, type BakuAsk } from "./requests.ts";

/**
 * - awake: nothing to do;
 * - busy: works on a request or a routine;
 * - asleep: its browser is closed;
 * - asking: waits for an answer;
 * - watching: the user has the mouse.
 */
export type BakuMood = "awake" | "busy" | "asleep" | "asking" | "watching";

export type TemplateId = keyof Messages["baku"]["templates"];

/** Starting points for a new Baku; the words are in `t.baku.templates`. */
export const TEMPLATES: { id: TemplateId; look: BakuLook }[] = [
  { id: "prices", look: { coat: "amber", mark: "star" } },
  { id: "news", look: { coat: "sky", mark: "wave" } },
  { id: "research", look: { coat: "indigo", mark: "moon" } },
  { id: "tester", look: { coat: "moss", mark: "spots" } },
  { id: "errands", look: { coat: "coral", mark: "leaf" } },
  { id: "listings", look: { coat: "plum", mark: "moon" } },
];

/** Names offered for a new Baku: short, soft, easy to say in any language. */
export const BAKU_NAMES = [
  "Momo", "Sora", "Yuzu", "Kumo", "Hoshi", "Tsuki", "Nori", "Mochi", "Kiku", "Haru",
  "Umi", "Hana", "Kaze", "Suzu", "Miso", "Ume", "Taro", "Koko", "Yuki", "Natsu",
];

/** A name no other Baku has yet. */
export function freeName(taken: readonly string[], random = Math.random): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const free = BAKU_NAMES.filter((n) => !used.has(n.toLowerCase()));
  if (free.length) return free[Math.floor(random() * free.length)]!;
  for (let i = 2; ; i++) {
    const name = `${BAKU_NAMES[0]} ${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Markdown as plain words, for a card or a notification. An interface drawn in the reply is left out: it only makes sense drawn. */
export function plainText(markdown: string): string {
  return withoutUi(markdown)
    .replace(/```[^\n]*\n?/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|>)\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** What the face of a Baku shows. */
export function moodOf(state: BakuState | undefined, thread: Thread | undefined, asking: boolean): BakuMood {
  if (asking) return "asking";
  if (state?.holder === "user" || state?.browser === "signin") return "watching";
  if (thread?.status === "running") return "busy";
  return state?.browser === "on" ? "awake" : "asleep";
}

/** In words, what it is doing. */
export function statusOf(mood: BakuMood, state: BakuState | undefined, t: Messages): string {
  if (mood === "watching") return state?.browser === "signin" ? t.baku.status.signin : t.baku.status.held;
  if (mood === "busy") {
    const site = hostOf(state?.tabs.find((tab) => tab.id === state.activeTab)?.url);
    return site ? t.baku.status.on(site) : t.baku.status.busy;
  }
  return t.baku.status[mood];
}

/** What the address bar of a Baku opens: an address, else a search. */
export const addressOrSearch = (typed: string) => normalizeUrl(typed) ?? `https://duckduckgo.com/?q=${encodeURIComponent(typed.trim())}`;

/**
 * Those that fit a row of `slots`, whose last ones go to "+" and, when some are left out, to "+3".
 * The one at `open` is always there: it takes the last place.
 */
export function slotsOf<T>(bakus: readonly T[], slots: number, open: number): T[] {
  if (bakus.length < slots) return [...bakus];
  const places = Math.max(0, slots - 2);
  return open >= places && places > 0 ? [...bakus.slice(0, places - 1), bakus[open]!] : bakus.slice(0, places);
}

/** Bakus in the order they were made. */
export const inOrder = (bakus: readonly Baku[]) => [...bakus].sort((a, b) => a.createdAt - b.createdAt);
