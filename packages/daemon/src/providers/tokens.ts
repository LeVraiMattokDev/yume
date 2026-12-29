import type { ModelTokens, SessionTotals, TurnUsage } from "@yume/protocol";

type Json = Record<string, unknown>;
type Tokens = Pick<TurnUsage, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens">;

const INPUT = ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "promptTokenCount"];
const OUTPUT = ["output_tokens", "outputTokens", "completion_tokens", "completionTokens", "candidatesTokenCount"];
/** Cache reads counted apart from the input (Claude, ACP). */
const READ_APART = ["cache_read_input_tokens", "cacheReadInputTokens", "cacheReadTokens", "cache_read_tokens", "cachedReadTokens"];
/** Cache reads counted inside the input (OpenAI, Gemini). */
const READ_INSIDE = ["cached_input_tokens", "cachedInputTokens", "cached_tokens", "cachedTokens", "cachedContentTokenCount", "cached"];
/** Reasoning counted apart from the output (Gemini, Antigravity, ACP); billed as output. */
const THINKING_APART = ["thinking_tokens", "thoughts_tokens", "thoughtTokens", "thoughtsTokenCount"];
const WRITE = ["cache_creation_input_tokens", "cacheCreationInputTokens", "cacheWriteTokens", "cache_write_tokens", "cachedWriteTokens"];

function count(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
}

function first(o: Json, keys: string[]): number | undefined {
  for (const k of keys) {
    const n = count(o[k]);
    if (n !== undefined) return n;
  }
  return undefined;
}

/**
 * Token counts from an agent's usage object, whatever its spelling. The result follows one rule:
 * `inputTokens` is the input billed at the base rate, cache reads and writes are counted apart
 * (OpenAI and Gemini count cached tokens inside the input; they are taken out). Reasoning reported
 * apart from the output is added to it, as APIs bill it.
 */
export function readTokens(u: unknown): Tokens {
  if (!u || typeof u !== "object") return {};
  const o = u as Json;
  let input = first(o, INPUT);
  const answer = first(o, OUTPUT);
  const thinking = first(o, THINKING_APART);
  const output = answer === undefined ? thinking : answer + (thinking ?? 0);
  const apart = first(o, READ_APART);
  const details = o.prompt_tokens_details as Json | undefined;
  const inside = apart === undefined ? (first(o, READ_INSIDE) ?? (details ? first(details, ["cached_tokens"]) : undefined)) : undefined;
  if (inside !== undefined && input !== undefined) input = Math.max(0, input - inside);
  const read = apart ?? inside;
  const write = first(o, WRITE);
  const out: Tokens = {};
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (read) out.cacheReadTokens = read;
  if (write) out.cacheWriteTokens = write;
  return out;
}

/**
 * The usage an ACP agent gives with its answer. Its total holds every kind of token, those read from the cache too.
 * Without room for them, as with Vibe, they are already in the input.
 */
export function readAcpTokens(u: Json): Tokens {
  const { cachedReadTokens, ...rest } = u;
  const own = [u.inputTokens, u.outputTokens, u.thoughtTokens].reduce<number>((sum, n) => sum + (count(n) ?? 0), 0);
  return readTokens(cachedReadTokens && u.totalTokens === own ? { ...rest, cachedInputTokens: cachedReadTokens } : u);
}

/** Claude Code `modelUsage`: `{ "claude-opus-5-5": { inputTokens, outputTokens, cacheReadInputTokens, …, costUSD } }`. */
export function readModelUsage(modelUsage: unknown): ModelTokens[] | undefined {
  if (!modelUsage || typeof modelUsage !== "object" || Array.isArray(modelUsage)) return undefined;
  const out: ModelTokens[] = [];
  for (const [model, raw] of Object.entries(modelUsage as Record<string, unknown>)) {
    if (!model || !raw || typeof raw !== "object") continue;
    const t = readTokens(raw);
    const cost = (raw as Json).costUSD ?? (raw as Json).costUsd;
    const entry: ModelTokens = {
      model,
      inputTokens: t.inputTokens ?? 0,
      outputTokens: t.outputTokens ?? 0,
      cacheReadTokens: t.cacheReadTokens ?? 0,
      cacheWriteTokens: t.cacheWriteTokens ?? 0,
    };
    if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) entry.costUsd = cost;
    if (entry.inputTokens + entry.outputTokens + entry.cacheReadTokens + entry.cacheWriteTokens > 0 || entry.costUsd) out.push(entry);
  }
  return out.length ? out : undefined;
}

const COUNTS = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const;

/**
 * This turn's share of a report whose API time, cost and models cover the whole session. `before`: the totals
 * after the previous turn. Unknown (a session older than this bookkeeping), only the turn's own
 * tokens are kept and the price list gives the cost.
 */
export function turnShare(usage: TurnUsage, before: SessionTotals | undefined): TurnUsage {
  const { costUsd, models, apiMs, ...own } = usage;
  if (!before) return own;
  const share = (models ?? []).map((m) => {
    const prev = before.models?.find((x) => x.model === m.model);
    const rest: ModelTokens = { ...m };
    for (const k of COUNTS) rest[k] -= prev?.[k] ?? 0;
    if (m.costUsd !== undefined) rest.costUsd = Math.max(0, m.costUsd - (prev?.costUsd ?? 0));
    return rest;
  });
  // Less than what the turn itself says it spent: the agent started counting again from zero.
  const restarted = COUNTS.some((k) => share.some((m) => m[k] < 0) || share.reduce((n, m) => n + m[k], 0) < (own[k] ?? 0));
  // Older sessions have no timing baseline. Wait for the next report in that case.
  const elapsed = apiMs != null && before.apiMs != null ? (apiMs < before.apiMs ? apiMs : apiMs - before.apiMs) : undefined;
  if (restarted) return { ...usage, apiMs: elapsed };
  const spent = share.filter((m) => COUNTS.some((k) => m[k] > 0));
  return {
    ...own,
    ...(elapsed != null ? { apiMs: elapsed } : {}),
    ...(costUsd !== undefined ? { costUsd: Math.max(0, costUsd - (before.costUsd ?? 0)) } : {}),
    ...(spent.length ? { models: spent } : {}),
  };
}

/** Adds two token reports field by field (several reports in one turn). */
export function addTokens(a: Tokens, b: Tokens): Tokens {
  const out: Tokens = { ...a };
  for (const k of COUNTS) {
    if (b[k] !== undefined) out[k] = (a[k] ?? 0) + b[k]!;
  }
  return out;
}
