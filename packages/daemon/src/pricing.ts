import type { TokenPrice } from "@yume/protocol";
import { CLAUDE_ALIASES, prettyModelId } from "./providers/models.ts";

/**
 * Public API list prices, to show what the tokens spent through Yume would cost on each
 * provider's API. Subscriptions bill differently: this is an estimate, labelled as such.
 *
 * USD per million tokens. `cacheWrite` is the shortest cache write (5 minutes at Anthropic, 30 at
 * OpenAI). Gemini and OpenAI models before GPT 5.6 do not bill cache writes apart, so it equals the
 * input price there. Long prompt surcharges (Claude Haiku 5.5 above 100K, GPT above 272K, Gemini 3.1
 * Pro above 200K) are left out: a turn sums many requests and their sizes are not known.
 *
 * Sources, read on PRICES_AS_OF:
 * - https://platform.claude.com/docs/en/about-claude/pricing
 * - https://developers.openai.com/api/docs/pricing (Standard tier)
 * - https://aistudio.google.com/docs/pricing (paid tier, Standard)
 * - https://docs.mistral.ai/inference/pricing (read on 2026-12-25)
 */
export const PRICES_AS_OF = "2026-12-21";

export interface ListedPrice extends TokenPrice {
  /** Official model id. */
  model: string;
}

interface Entry extends ListedPrice {
  /** The price applies from this day (inclusive, UTC). */
  since?: string;
  /** The price applies until this day (exclusive, UTC). */
  until?: string;
}

/** Cache writes cost a quarter more than the input. */
const cached = (model: string, input: number, output: number, cacheRead: number): Entry => ({
  model,
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
});

/** Cache writes are not billed apart: they cost the input price. */
const flat = (model: string, input: number, output: number, cacheRead: number, dates: Pick<Entry, "since" | "until"> = {}): Entry => ({
  model,
  input,
  output,
  cacheRead,
  cacheWrite: input,
  ...dates,
});

const PRICES: Entry[] = [
  // Anthropic
  cached("claude-fable-5-2", 8, 40, 0.2),
  cached("claude-mythos-5-2", 8, 40, 0.2),
  cached("claude-fable-5-1", 10, 50, 0.25),
  cached("claude-mythos-5-1", 10, 50, 0.25),
  cached("claude-fable-5", 10, 50, 1),
  cached("claude-mythos-5", 10, 50, 1),
  cached("claude-opus-5-6", 4, 20, 0.2),
  cached("claude-opus-5-5", 4, 20, 0.2),
  cached("claude-opus-5", 5, 25, 0.5),
  cached("claude-opus-4-8", 5, 25, 0.5),
  cached("claude-opus-4-7", 5, 25, 0.5),
  cached("claude-opus-4-6", 5, 25, 0.5),
  cached("claude-opus-4-5", 5, 25, 0.5),
  cached("claude-opus-4-1", 15, 75, 1.5),
  cached("claude-opus-4", 15, 75, 1.5),
  cached("claude-sonnet-5-6", 2, 10, 0.1),
  cached("claude-sonnet-5-5", 2, 10, 0.1),
  cached("claude-sonnet-5", 2, 10, 0.2),
  cached("claude-sonnet-4-6", 3, 15, 0.3),
  cached("claude-sonnet-4-5", 3, 15, 0.3),
  cached("claude-sonnet-4", 3, 15, 0.3),
  cached("claude-haiku-5-5", 0.1, 0.5, 0.01),
  cached("claude-haiku-4-5", 1, 5, 0.1),
  // OpenAI
  cached("gpt-6.3-astra", 8, 40, 0.4),
  cached("gpt-6.2-astra", 8, 40, 0.4),
  cached("gpt-6-astra", 10, 50, 1),
  cached("gpt-6.2-sol", 2, 10, 0.1),
  cached("gpt-6.1-sol", 2, 10, 0.1),
  cached("gpt-6-sol", 2, 10, 0.2),
  cached("gpt-6.1-terra", 1, 5, 0.05),
  cached("gpt-6-luna", 0.1, 0.5, 0.01),
  cached("gpt-5.6-sol", 5, 30, 0.5),
  cached("gpt-5.6-terra", 2, 12, 0.2),
  cached("gpt-5.6-luna", 0.2, 1.2, 0.02),
  flat("gpt-5.5", 5, 30, 0.5),
  flat("gpt-5.5-pro", 30, 180, 30),
  flat("gpt-5.4", 2.5, 15, 0.25),
  flat("gpt-5.4-pro", 30, 180, 30),
  flat("gpt-5.4-mini", 0.75, 4.5, 0.075),
  flat("gpt-5.4-nano", 0.2, 1.25, 0.02),
  flat("gpt-5.3-codex", 1.75, 14, 0.175),
  flat("gpt-5.2", 1.75, 14, 0.175),
  flat("gpt-5.2-pro", 21, 168, 21),
  flat("gpt-5.1", 1.25, 10, 0.125),
  // Google
  flat("gemini-4-carbon", 4, 20, 0.2),
  flat("gemini-4-neon", 3, 15, 0.15),
  flat("gemini-4-hydrogen", 1.5, 7.5, 0.075),
  flat("gemini-helium", 1.5, 7.5, 0.075),
  flat("gemini-3.8-flash", 0.75, 3.75, 0.075, { until: "2027-01-01" }),
  flat("gemini-3.8-flash", 1.5, 7.5, 0.15, { since: "2027-01-01" }),
  flat("gemini-3.6-flash", 0.75, 3.75, 0.075, { until: "2027-01-01" }),
  flat("gemini-3.6-flash", 1.5, 7.5, 0.15, { since: "2027-01-01" }),
  flat("gemini-3.5-flash-lite", 0.3, 2.5, 0.03),
  flat("gemini-3.1-pro-preview", 2, 12, 0.2),
  flat("gemini-3.1-flash-lite", 0.25, 1.5, 0.025),
  flat("gemini-3-flash-preview", 0.5, 3, 0.05),
  flat("gemini-2.5-flash-lite", 0.1, 0.4, 0.01),
  // Mistral
  flat("mistral-large-4", 0.7, 2.1, 0.07),
  flat("mistral-5-flash", 0.21, 0.6, 0.025),
  flat("mistral-5-nano", 0.105, 0.3, 0.0125),
];

const BY_KEY = new Map<string, Entry[]>();
for (const e of PRICES) {
  const key = keyOf(e.model);
  BY_KEY.set(key, [...(BY_KEY.get(key) ?? []), e]);
}

/** Models this version of Yume does not know, priced by the feed (`price-feed.ts`). */
let fetched = new Map<string, Entry[]>();

export function setFetchedPrices(prices: ListedPrice[]) {
  fetched = new Map(prices.map((p) => [keyOf(p.model), [p]]));
}

const entriesOf = (key: string) => BY_KEY.get(key) ?? fetched.get(key);

/** Lower case, dots and spaces as dashes, no ".0": "GPT 6.3 Astra" and "gpt-6.3-astra" share one key, "mistral-large-4-0" and "Mistral Large 4" too. */
function keyOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s_.]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .replace(/-(\d+)-0(?=-|$)/g, "-$1");
}

/** Words that name a variant of the same model, not another model. */
const VARIANT_WORDS = new Set(["minimal", "low", "medium", "high", "xhigh", "max", "thinking", "latest", "1m"]);
const FAMILIES = "opus|sonnet|haiku|fable|mythos";

/**
 * Official id for a model name as agents write it: "claude-opus-5-5", "Claude Opus 5.5",
 * "us.anthropic.claude-opus-5-5-v1:0", "claude-opus-4-6[1m]", "sonnet-4.5-thinking",
 * "Gemini 4 Neon (High)", "gpt-6.3-astra-2026-11-02". Null when no known model matches.
 */
export function officialModel(name: string | null | undefined): string | null {
  if (!name) return null;
  let s = name
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, "")
    .replace(/\s*\([^)]*\)$/, "")
    .replace(/^models\//, "")
    .replace(/^[a-z0-9-]+\//, "")
    .replace(/^(?:(?:us|eu|apac|global)\.)?anthropic\./, "")
    .replace(/-v\d+(?::\d+)?$/, "")
    .replace(/@\d{8}$/, "");
  s = keyOf(s)
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-\d{8}$/, "");
  const words = s.split("-");
  while (words.length) {
    const found = match(words.join("-"));
    if (found) return found;
    if (!VARIANT_WORDS.has(words[words.length - 1]!)) break;
    words.pop();
  }
  return null;
}

function match(key: string): string | null {
  const direct = entriesOf(key);
  if (direct) return direct[0]!.model;
  // Cursor and older names: "claude-4-5-sonnet", "sonnet-4-5", "opus".
  const reordered =
    new RegExp(`^(?:claude-)?(\\d+(?:-\\d+)?)-(${FAMILIES})$`).exec(key) ?? new RegExp(`^(?:claude-)?(${FAMILIES})-(\\d+(?:-\\d+)?)$`).exec(key);
  if (reordered) {
    const [a, b] = [reordered[1]!, reordered[2]!];
    const family = /^\d/.test(a) ? b : a;
    const version = /^\d/.test(a) ? a : b;
    return entriesOf(`claude-${family}-${version}`)?.[0]!.model ?? null;
  }
  const alias = CLAUDE_ALIASES.find((a) => a.alias === key.replace(/^claude-/, ""));
  return alias ? alias.fallback : null;
}

/** List price of a model on a given day (ms epoch), or null when no public price is known. */
export function priceOf(model: string | null | undefined, at = Date.now()): TokenPrice | null {
  const official = officialModel(model);
  if (!official) return null;
  const day = new Date(at).toISOString().slice(0, 10);
  const entry = entriesOf(keyOf(official))?.find((e) => (!e.since || e.since <= day) && (!e.until || day < e.until));
  return entry ? { input: entry.input, output: entry.output, cacheRead: entry.cacheRead, cacheWrite: entry.cacheWrite } : null;
}

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** API equivalent in USD for some tokens, or null when the model has no known price. */
export function estimateCost(model: string | null | undefined, tokens: TokenCounts, at = Date.now()): number | null {
  const p = priceOf(model, at);
  if (!p) return null;
  return (
    (tokens.inputTokens * p.input + tokens.outputTokens * p.output + tokens.cacheReadTokens * p.cacheRead + tokens.cacheWriteTokens * p.cacheWrite) /
    1_000_000
  );
}

/**
 * What the cache spared: the same prompts without it would pay every cached token as input. Writes
 * cost more than input on some models, which is deducted. Null when the model has no known price.
 */
export function cacheSavings(model: string | null | undefined, tokens: TokenCounts, at = Date.now()): number | null {
  const p = priceOf(model, at);
  return p && (tokens.cacheReadTokens * (p.input - p.cacheRead) - tokens.cacheWriteTokens * (p.cacheWrite - p.input)) / 1_000_000;
}

const allTokens = (t: TokenCounts) => t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheWriteTokens;

/**
 * Cost of each model of a turn that also reported its total. A model with its own cost keeps it;
 * what the total leaves goes to the others, in proportion to their list price when all of them
 * have one, else to their tokens. Without a total, models without a cost stay without one.
 */
export function shareCost(models: (TokenCounts & { model: string; costUsd?: number })[], total: number | undefined, at = Date.now()): (number | null)[] {
  const costs = models.map((m) => m.costUsd ?? null);
  const missing = models.flatMap((m, i) => (m.costUsd === undefined ? [i] : []));
  if (total === undefined || !Number.isFinite(total) || !missing.length) return costs;
  const rest = Math.max(0, total - costs.reduce<number>((n, c) => n + (c ?? 0), 0));
  const prices = missing.map((i) => estimateCost(models[i]!.model, models[i]!, at));
  let weights = prices.every((p) => p !== null) ? (prices as number[]) : missing.map((i) => allTokens(models[i]!));
  if (!(weights.reduce((a, b) => a + b, 0) > 0)) weights = missing.map(() => 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  missing.forEach((i, k) => (costs[i] = (rest * weights[k]!) / sum));
  return costs;
}

/** Display name: official names keep their exact version ("Claude Opus 5.5", "GPT 6.3 Astra"). */
export function modelLabel(model: string): string {
  return prettyModelId(officialModel(model) ?? model);
}
