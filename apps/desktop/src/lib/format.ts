import { getLocale, getT } from "../i18n/index.ts";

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

/** `toFixed` with the reader's decimal mark. */
export function formatFixed(n: number, digits: number, locale = getLocale()): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(n);
}

export function formatTokens(n?: number, locale = getLocale()): string | null {
  if (n == null) return null;
  if (n >= 1_000_000) return `${formatFixed(n / 1_000_000, n >= 10_000_000 ? 0 : 1, locale)}M`;
  return n >= 1000 ? `${formatFixed(n / 1000, n >= 10_000 ? 0 : 1, locale)}k` : String(n);
}

/** US dollars in the reader's format; cents below a dollar, "< $0.01" for crumbs. `narrowSymbol`: "0,14 $" where French writes "0,14 $US". */
export function formatUsd(n: number, locale = getLocale(), currencyDisplay: "symbol" | "narrowSymbol" = "symbol"): string {
  const money = (v: number, digits: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  if (n > 0 && n < 0.01) return `< ${money(0.01, 2)}`;
  return money(n, n >= 1000 ? 0 : 2);
}

export function formatDuration(ms?: number, locale = getLocale()): string | null {
  if (ms == null) return null;
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${formatFixed(ms / 1000, 1, locale)} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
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
