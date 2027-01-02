import type { LocalUsage, ModelUsage, ProviderUsage, QuotaWindow, QuotaWindowKind, UsagePeriod, UsageReport } from "@yume/protocol";
import type { Messages } from "../i18n/en.ts";

export const PERIODS: UsagePeriod[] = ["24h", "7d", "30d", "90d", "all"];

/** What the figures count. */
export type Metric = "cost" | "tokens";

/** Token counts as the daemon reports them: input at the base rate, cache reads and writes apart. */
export interface Tokens {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/**
 * Every token of a turn, cache included. The figures and the Limits view both show this sum, so the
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

/** The agents Yume knows, in the order they are stacked. Their colors were checked together (`tokens.css`). */
const AGENTS = ["claude-code", "codex", "gemini", "cursor", "antigravity", "mistral-vibe"];

export const agentColor = (id: string) => (AGENTS.includes(id) ? `var(--agent-${id})` : "var(--color-ink-mute)");

const rank = (id: string) => (AGENTS.includes(id) ? AGENTS.indexOf(id) : AGENTS.length);

/** The cards of the Limits view, always in the same order: agents that report no limits come last. */
export const limitsOrder = (usage: ProviderUsage[]): ProviderUsage[] =>
  usage.toSorted((a, b) => Number(a.status === "unsupported") - Number(b.status === "unsupported") || rank(a.providerId) - rank(b.providerId));

/** What one agent did in Yume: "4 requests, 290k tokens (3 without a token count)". */
export function localText(t: Messages["usage"], week: LocalUsage, formatCount: (n: number) => string, formatTokens: (n: number) => string): string {
  if (!week.turns) return t.none;
  const turns = t.turns(formatCount(week.turns), week.turns);
  const unmeasured = week.unmeasured ?? 0;
  if (unmeasured >= week.turns) return t.noTokenCount(turns);
  const tokens = totalTokens(week);
  const text = t.localWeek(turns, formatTokens(tokens), tokens);
  return unmeasured ? t.partTokenCount(text, formatCount(unmeasured)) : text;
}

/** Why a card shows no limits. Cursor has some, which only its own terminal app shows. */
export const noLimitsText = (t: Messages["usage"], providerId: string) => (providerId === "cursor" ? t.cursorLimits : t.unavailable);

/** Tokens and what they cost; a null cost with tokens has no known price. */
export interface Amount {
  tokens: number;
  costUsd: number | null;
}

export const amountIn = (metric: Metric, a: Amount) => (metric === "tokens" ? a.tokens : (a.costUsd ?? 0));

/** Flex share of a part. In hundredths: amounts under a dollar would leave a bar partly empty (flex-grow under 1). */
export const flexShare = (part: number, whole: number) => (part / whole) * 100;

const NOTHING: Amount = { tokens: 0, costUsd: null };

export function addAmounts(amounts: Amount[]): Amount {
  return amounts.reduce((sum, a) => ({ tokens: sum.tokens + a.tokens, costUsd: addKnown(sum.costUsd, a.costUsd) }), NOTHING);
}

/** A sum that stays unknown until one of its terms is known. */
const addKnown = (a: number | null, b: number | null) => (b === null ? a : (a ?? 0) + b);

export interface AgentUsage extends Amount {
  id: string;
  turns: number;
  /** One amount per slice of the report, empty ones included. */
  slices: Amount[];
}

export interface UsageSummary extends Amount, Required<Tokens> {
  turns: number;
  savedUsd: number | null;
  /** Where the cost comes from; null when nothing has a price. */
  source: ModelUsage["source"];
  /** Models with turns left out of the cost: no public price. */
  unpriced: ModelUsage[];
  /** In stacking order. */
  agents: AgentUsage[];
  models: ModelUsage[];
}

/** The figures of a report without the agents the reader hides. */
export function summarize(report: UsageReport, hidden: string[]): UsageSummary {
  const models = report.models.filter((m) => !hidden.includes(m.providerId));
  const sum = (key: keyof Tokens) => models.reduce((n, m) => n + m[key], 0);
  const agents = report.agents
    .filter((a) => !hidden.includes(a.providerId))
    .map(({ providerId: id, turns }): AgentUsage => {
      const slices = sliceAmounts(
        report.starts.length,
        models.filter((m) => m.providerId === id),
      );
      return { id, turns, slices, ...addAmounts(slices) };
    })
    .sort((a, b) => rank(a.id) - rank(b.id));
  const sources = new Set(models.map((m) => m.source).filter((s) => s !== null));
  return {
    turns: agents.reduce((n, a) => n + a.turns, 0),
    ...addAmounts(agents),
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    cacheReadTokens: sum("cacheReadTokens"),
    cacheWriteTokens: sum("cacheWriteTokens"),
    savedUsd: models.reduce<number | null>((n, m) => addKnown(n, m.savedUsd), null),
    source: sources.size > 1 ? "both" : ([...sources][0] ?? null),
    unpriced: models.filter((m) => !m.complete),
    agents,
    models,
  };
}

/** What some models spent in each slice of a report. */
export function sliceAmounts(count: number, models: ModelUsage[]): Amount[] {
  const slices = Array.from({ length: count }, () => NOTHING);
  for (const { points } of models) for (const p of points) slices[p.slice] = addAmounts([slices[p.slice]!, p]);
  return slices;
}

/** Round graduations from 0 to just above `max`, never closer than `finest`. */
export function axisTicks(max: number, finest: number): number[] {
  const rough = Math.max(max / 4, finest);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * [1, 2, 5, 10].find((n) => n * power >= rough * (1 - 1e-9))!;
  const count = Math.max(1, Math.ceil(max / step - 1e-9));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

/** Which of `count` slices get a label on the axis: at most `most`, the latest always. */
export function labelledSlices(count: number, most: number): number[] {
  const every = Math.ceil(count / most);
  return Array.from({ length: Math.ceil(count / every) }, (_, i) => count - 1 - i * every).reverse();
}
