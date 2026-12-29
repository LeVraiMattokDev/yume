import type { Message } from "@yume/protocol";
import type { Messages } from "../i18n/en.ts";

/** Time a reply takes: "42 s", "3 min 5 s", "2 h 30 min". */
export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const minutes = Math.floor(s / 60);
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${minutes} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${minutes % 60} min`;
}

function formatTps(value: number, locale: string) {
  return value.toLocaleString(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }) + " TPS";
}

export function workingLabel(provider: string, ms: number, rate: number | null, t: Messages, locale: string) {
  const time = ms < 1000 ? t.message.working(provider) : t.message.workingFor(provider, formatElapsed(ms));
  return rate == null ? time : time + ", " + t.message.estimatedRate(formatTps(rate, locale));
}

export function workedLabel(provider: string, message: Pick<Message, "createdAt" | "updatedAt" | "turnStats">, t: Messages, locale: string) {
  const ms = message.turnStats?.durationMs ?? message.updatedAt - message.createdAt;
  const rate = message.turnStats?.averageTps;
  if (ms < 1000 && rate == null) return null;
  const time = t.message.workedFor(provider, ms < 1000 ? "< 1 s" : formatElapsed(ms));
  return rate == null ? time : time + ", " + t.message.averageRate(formatTps(rate, locale));
}
