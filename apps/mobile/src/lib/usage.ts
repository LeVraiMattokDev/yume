import type { ProviderInfo, ProviderUsage, QuotaWindow } from "@yume/protocol";
import { formatCount, formatTokens, formatTokensTick, formatUsd, formatUsdTick } from "@yume/desktop/src/lib/format.ts";
import type { Amount, Metric } from "@yume/desktop/src/lib/usage.ts";

const BILLION = 1_000_000_000;
/** "2,150M": the desktop app shortens billions with a compact notation that not every engine has. */
const inMillions = (n: number) => `${formatCount(Math.round(n / 1_000_000))}M`;

/** "13k", "5.0M". */
export const tokensText = (n: number): string => (n >= BILLION ? inMillions(n) : formatTokens(n)!);

/** An amount in the figure on show; null when its tokens have no known price. */
export function amountText(metric: Metric, { tokens, costUsd }: Amount): string | null {
  if (metric === "tokens") return tokensText(tokens);
  return costUsd === null && tokens > 0 ? null : formatUsd(costUsd ?? 0);
}

/** A graduation of the chart, with only the digits its step needs. From 10,000 the desktop app writes it compact too. */
export function tickText(metric: Metric, n: number, step: number): string {
  if (metric === "cost") return n >= 10_000 ? formatUsd(n, undefined, "narrowSymbol") : formatUsdTick(n, step);
  return n >= BILLION ? inMillions(n) : formatTokensTick(n);
}

/** Those with something to say about their limits: agents that are off or not installed have not. */
export function limitsShown(usage: ProviderUsage[], providers: ProviderInfo[]): ProviderUsage[] {
  const off = new Set(providers.filter((p) => p.enabled === false).map((p) => p.id));
  return usage
    .filter((u) => u.status !== "missing" && !off.has(u.providerId))
    .sort((a, b) => Number(a.status === "unsupported") - Number(b.status === "unsupported"));
}

/** What is left of a window, in percent; null once a new window started since the last read. */
export const leftOf = (w: QuotaWindow, now: number): number | null => (w.resetsAt && w.resetsAt <= now ? null : Math.round((1 - w.usedFraction) * 100));
