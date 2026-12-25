import type { RoutineTrigger } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";

/* Reading of tool calls and requests, shared with the mobile app: nothing here may need a browser or Vite. */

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

/** "Click · Sign in" with its verb in the reader's language. */
export function toolTitle(title: string, t: Messages): string {
  const [verb, ...rest] = title.split(" · ");
  return [t.message.verbs[verb!] ?? verb, ...rest].join(" · ");
}

export function hostOf(url: string | undefined): string {
  try {
    const { protocol, host } = new URL(url ?? "");
    return protocol === "http:" || protocol === "https:" ? host.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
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

/** The time alone today, "Tue 14:30" within the week, "3 Jan 14:30" further away. */
export function moment(at: number, locale: string, now = Date.now()): string {
  const time = clock(new Date(at), locale);
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return time;
  const date = days > 0 && days < 7 ? { weekday: "short" as const } : { day: "numeric" as const, month: "short" as const };
  return `${new Date(at).toLocaleDateString(locale, date)} ${time}`;
}
