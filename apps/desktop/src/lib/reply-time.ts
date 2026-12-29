import type { Message } from "@yume/protocol";
import type { Messages } from "../i18n/en.ts";

export function replyAgent(id: string | undefined, currentId: string | undefined, currentLabel: string, providers: readonly { id: string; label: string }[]) {
  if (!id || id === currentId) return currentLabel;
  return providers.find((p) => p.id === id)?.label ?? id;
}

/** Time a reply takes: "42 s", "3 min 5 s", "2 h 30 min". */
export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const minutes = Math.floor(s / 60);
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${minutes} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${minutes % 60} min`;
}

function formatTps(value: number, locale: string, t: Messages) {
  if (value < 0.1) return "< " + (0.1).toLocaleString(locale) + " TPS";
  return t.message.estimatedRate(value.toLocaleString(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }) + " TPS");
}

export function workingLabel(provider: string, ms: number, rate: number | null, t: Messages, locale: string) {
  const time = ms < 1000 ? t.message.working(provider) : t.message.workingFor(provider, formatElapsed(ms));
  return rate == null ? time : time + ", " + formatTps(rate, locale, t);
}

export function workedLabel(provider: string, message: Pick<Message, "createdAt" | "updatedAt" | "turnStats">, t: Messages, locale: string) {
  const ms = message.turnStats?.durationMs ?? message.updatedAt - message.createdAt;
  const rate = message.turnStats?.averageTps;
  if (ms < 1000 && rate == null) return null;
  const time = t.message.workedFor(provider, ms < 1000 ? "< 1 s" : formatElapsed(ms));
  if (rate == null) return time;
  const label = (message.turnStats?.waitMs ?? 0) > 0 ? t.message.activeRate : t.message.averageRate;
  return time + ", " + label(formatTps(rate, locale, t));
}
