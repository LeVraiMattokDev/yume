import type { QuotaWindow, QuotaWindowKind } from "@yume/protocol";

/** Token counts as the daemon reports them: input at the base rate, cache reads and writes apart. */
export interface Tokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/**
 * Every token of a turn, cache included. The Models and Limits views both show this sum, so the
 * same turns give the same total (a daemon older than 0.2.3 sends no cache counts: they count as 0).
 */
export const totalTokens = (t: Tokens) => t.inputTokens + t.outputTokens + (t.cacheReadTokens ?? 0) + (t.cacheWriteTokens ?? 0);

const HOUR = 3_600_000;
const WINDOW_MS: Record<QuotaWindowKind, number | null> = { "5h": 5 * HOUR, day: 24 * HOUR, week: 168 * HOUR, month: 720 * HOUR, other: null };

export interface QuotaPace {
  /** Share of the window still to come, 0 to 1: what would be left with an even use. */
  expected: number;
  /** Points of quota left above (positive) or below (negative) that even use. */
  margin: number;
}

/** Compares the quota left with the time left. Null without a reset time to come or a known length. */
export function quotaPace(w: QuotaWindow, now = Date.now()): QuotaPace | null {
  const length = w.durationMs ?? WINDOW_MS[w.kind];
  if (!length || !w.resetsAt || w.resetsAt <= now) return null;
  const expected = Math.min(1, (w.resetsAt - now) / length);
  return { expected, margin: Math.round((1 - w.usedFraction - expected) * 100) };
}
