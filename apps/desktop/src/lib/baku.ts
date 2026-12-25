import type { Baku, BakuLook, BakuState, RoutineTrigger, Thread } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { normalizeUrl } from "./browser-url.ts";
import { withoutUi } from "./chat-ui.ts";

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

export function hostOf(url: string | undefined): string {
  try {
    const { protocol, host } = new URL(url ?? "");
    return protocol === "http:" || protocol === "https:" ? host.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

/** What the address bar of a Baku opens: an address, else a search. */
export const addressOrSearch = (typed: string) => normalizeUrl(typed) ?? `https://duckduckgo.com/?q=${encodeURIComponent(typed.trim())}`;

export type AskKind = keyof Pick<Messages["baku"]["ask"], "buy" | "send" | "publish" | "delete" | "sign" | "upload" | "hand_over" | "routine">;
const ASK_KINDS: readonly string[] = ["buy", "send", "publish", "delete", "sign", "upload", "hand_over", "routine"] satisfies AskKind[];

/** A question of a Baku, read from its approval request. */
export interface BakuAsk {
  kind: AskKind;
  /** The button, the files, the title of the routine, what the user has to do. */
  about: string;
  site: string;
  trigger?: RoutineTrigger;
  prompt?: string;
}

export function askOf({ toolName, title, input }: { toolName: string; title: string; input?: unknown }): BakuAsk | null {
  const { kind, site, trigger, prompt } = (input ?? {}) as Partial<BakuAsk>;
  if (!toolName.startsWith("baku:") || !kind || !ASK_KINDS.includes(kind)) return null;
  return { kind, about: title.split(" · ").slice(1).join(" · "), site: site ?? "", trigger, prompt };
}

/** The site a question is about, when it has one. Shown even if the words of the page name it, or another one. */
export const siteOf = ({ kind, about, site }: BakuAsk) => (kind === "hand_over" || about === site ? "" : site);

/** Sunday first, as the trigger counts them. */
export function weekdays(locale: string): string[] {
  const f = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => f.format(Date.UTC(2024, 0, 7 + i)));
}

const WORK_DAYS = "1,2,3,4,5";

/** "14:30", or "2:30 PM" for those who write it so. */
const clock = (at: Date, locale: string) => at.toLocaleTimeString(locale, { timeStyle: "short" });

/** When a routine runs, in words. */
export function triggerText(trigger: RoutineTrigger, t: Messages, locale: string): string {
  switch (trigger.kind) {
    case "every":
      return t.baku.routine.every(...interval(trigger.minutes));
    case "daily": {
      const time = clock(new Date(`2024-01-01T${trigger.time}`), locale);
      const days = trigger.days && [...trigger.days].sort((a, b) => a - b);
      if (!days || days.length === 7) return t.baku.routine.daily(time);
      if (days.join() === WORK_DAYS) return t.baku.routine.workdays(time);
      const names = weekdays(locale);
      return t.baku.routine.onDays(days.map((d) => names[d]).join(", "), time);
    }
    case "once":
      return moment(trigger.at, locale);
    case "watch": {
      const every = t.baku.routine.every(...interval(trigger.minutes));
      return `${t.baku.routine.watch(hostOf(trigger.url) || trigger.url)}, ${every[0]!.toLowerCase()}${every.slice(1)}`;
    }
  }
}

/** Minutes in the largest unit that divides them: 120 is 2 hours, 90 stays 90 minutes. */
export function interval(minutes: number): [count: number, unit: "minute" | "hour" | "day"] {
  if (minutes % 1440 === 0) return [minutes / 1440, "day"];
  if (minutes % 60 === 0) return [minutes / 60, "hour"];
  return [minutes, "minute"];
}

/** "Click · Sign in" with its verb in the reader's language. */
export function toolTitle(title: string, t: Messages): string {
  const [verb, ...rest] = title.split(" · ");
  return [t.message.verbs[verb!] ?? verb, ...rest].join(" · ");
}

/** The time alone today, "Tue 14:30" within the week, "3 Jan 14:30" further away. */
export function moment(at: number, locale: string, now = Date.now()): string {
  const time = clock(new Date(at), locale);
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return time;
  const date = days > 0 && days < 7 ? { weekday: "short" as const } : { day: "numeric" as const, month: "short" as const };
  return `${new Date(at).toLocaleDateString(locale, date)} ${time}`;
}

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
