import type { UsageReport } from "@yume/protocol";
import { getLocale, getT } from "../i18n/index.ts";

export function formatTps(value: number) {
  return value.toLocaleString(getLocale(), { maximumFractionDigits: value < 10 ? 1 : 0 }) + " TPS";
}

const HOUR = 3_600_000;

const formatters = new Map<string, Intl.RelativeTimeFormat>();
function rtfFor(locale: string) {
  let rtf = formatters.get(locale);
  // English reads well narrow ("3m ago"); French narrow gives "-3 min", so the others use short.
  if (!rtf) formatters.set(locale, (rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: locale === "en" ? "narrow" : "short" })));
  return rtf;
}

export function relativeTime(ts: number, now = Date.now()): string {
  const locale = getLocale();
  const rtf = rtfFor(locale);
  const s = Math.round((ts - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 45) return getT().time.now;
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86_400 * 7) return rtf.format(Math.round(s / 86_400), "day");
  return new Date(ts).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** Age for narrow places, without "ago": "5m" in English, "5 min" in French. */
export function shortAge(ts: number, now = Date.now()): string {
  const locale = getLocale();
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45 || s >= 86_400 * 7) return relativeTime(ts, now);
  const [value, unit] = s < 3600 ? [s / 60, "minute"] : s < 86_400 ? [s / 3600, "hour"] : [s / 86_400, "day"];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: locale === "en" ? "narrow" : "short" }).format(Math.max(1, Math.round(value)));
}

const moments = new Map<string, Intl.DateTimeFormat>();

/** "December 25, 2026 at 2:45 AM". The formatter is kept: a long thread writes hundreds of them. */
export function formatMoment(ts: number): string {
  const locale = getLocale();
  let moment = moments.get(locale);
  if (!moment) moments.set(locale, (moment = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" })));
  return moment.format(ts);
}

/** `toFixed` with the reader's decimal mark. */
export function formatFixed(n: number, digits: number, locale = getLocale()): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(n);
}

export function formatTokens(n?: number, locale = getLocale()): string | null {
  if (n == null) return null;
  if (n >= 1_000_000_000) return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  if (n >= 1_000_000) return `${formatFixed(n / 1_000_000, n >= 10_000_000 ? 0 : 1, locale)}M`;
  return n >= 1000 ? `${formatFixed(n / 1000, n >= 10_000 ? 0 : 1, locale)}k` : String(n);
}

/** Graduation of a token axis: "5M" and "1.5M", where a figure says "5.0M". */
export const formatTokensTick = (n: number, locale = getLocale()) => formatTokens(n, locale)!.replace(/\D0(?=\D)/, "");

/** US dollars in the reader's format; cents below a dollar, "< $0.01" for crumbs. `narrowSymbol`: "0,14 $" where French writes "0,14 $US". */
export function formatUsd(n: number, locale = getLocale(), currencyDisplay: "symbol" | "narrowSymbol" = "symbol"): string {
  const money = (v: number, digits: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  if (n > 0 && n < 0.01) return `< ${money(0.01, 2)}`;
  return money(n, n >= 1000 ? 0 : 2);
}

/** A list price in US dollars, with the decimals it needs: "$8.00", "$0.075". */
export function formatPrice(n: number, locale = getLocale()): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
}

/** Graduation of a money axis: only the digits its step needs, shortened when large ("$20K"). */
export function formatUsdTick(n: number, step: number, locale = getLocale()): string {
  const digits = step < 1 ? 2 : 0;
  const size = n >= 10_000 ? { notation: "compact" as const, maximumFractionDigits: 1 } : { minimumFractionDigits: digits, maximumFractionDigits: digits };
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", ...size }).format(n);
}

/** A share between 0 and 1; "< 1%" for crumbs. */
export function formatShare(share: number, locale = getLocale()): string {
  const percent = (n: number) => new Intl.NumberFormat(locale, { style: "percent" }).format(n);
  return share > 0 && share < 0.01 ? `< ${percent(0.01)}` : percent(share);
}

/** A whole count with the reader's digit grouping: "1,284,000". */
export const formatCount = (n: number, locale = getLocale()) => new Intl.NumberFormat(locale).format(n);

/** A slice of the usage chart: `short` along its axis, `full` where it stands alone. */
export function formatSlice(at: number, unit: UsageReport["unit"], length: "short" | "full", locale = getLocale()): string {
  const date = new Date(at);
  const write = (options: Intl.DateTimeFormatOptions, when = date) => when.toLocaleString(locale, options);
  const full = length === "full";
  switch (unit) {
    case "hour": {
      if (!full) return write({ hour: "numeric", minute: "2-digit" });
      const options = { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" } as const;
      const name = write(options);
      // The hour that comes twice in autumn is told apart by its offset.
      const twice = [at - HOUR, at + HOUR].some((other) => write(options, new Date(other)) === name);
      return twice ? write({ ...options, timeZoneName: "short" }) : name;
    }
    case "month":
      return write(full ? { month: "long", year: "numeric" } : { month: "short", year: "2-digit" });
    case "week":
    case "day": {
      if (!full) return write({ day: "numeric", month: "short" });
      const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
      return unit === "week" ? getT().usage.weekOf(write({ day: "numeric", month: "long", year })) : write({ weekday: "long", day: "numeric", month: "long", year });
    }
  }
}

/** Time a reply takes: "42 s", "3 min 5 s", "2 h 30 min". */
export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const minutes = Math.floor(s / 60);
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${minutes} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${minutes % 60} min`;
}

/** Stopwatch for narrow places: "0:07", "12:40", "1:05:09". */
export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return s < 3600 ? `${minutes}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(minutes % 60)}:${two(s % 60)}`;
}

/** Last path segment, for compact display. */
export function basename(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}
