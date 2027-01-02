import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelUsage, ProviderInfo, ProviderQuota, ProviderUsage, QuotaGroup, QuotaWindowKind, UsagePeriod, UsageReport, UsageTotals } from "@yume/protocol";
import { cacheSavings, estimateCost, modelLabel, officialModel, priceOf, PRICES_AS_OF } from "./pricing.ts";
import { claudeQuota } from "./providers/claude-code.ts";
import { readCodexQuota } from "./providers/codex-app-server.ts";
import { readVibeQuota } from "./providers/mistral-vibe.ts";
import { captureOutput, killTree, LineSplitter, resolveCommand, spawnCommand } from "./providers/process.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { SettingsService } from "./settings.ts";
import { slices } from "./slices.ts";
import type { Store } from "./store.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Demo agent: never counted. */
const HIDDEN = ["mock"];
/** Free reads are reused for this long unless the user asks for a refresh. */
const FRESH_MS = 60_000;
/** A plan rarely changes, and reading it starts the CLI. */
const PLAN_FRESH_MS = HOUR;
/** Agents that tell their plan but not what is left of it. */
const PLAN_ONLY = ["cursor"];

/**
 * Subscription usage per provider, from what each CLI really exposes:
 * - Codex: `account/rateLimits/read` on `codex app-server` (free, no model request);
 * - Antigravity: `agy usage --json` (free);
 * - Claude Code: `rate_limit_event` seen during turns; a check sends a tiny Haiku request;
 * - Mistral Vibe: `_account/read` after each turn; a check is free but takes the time Vibe needs to start;
 * - Cursor Agent: the plan only (`about --format json`, free). Its limits only show in its own
 *   terminal app (`/usage`), which no option or output format gives;
 * - Gemini CLI: nothing exposed, only what Yume counted locally.
 * Numbers are never estimated: without data, the status says so.
 */
export class UsageService {
  private inflight = new Map<string, Promise<void>>();
  private errors = new Map<string, string>();
  private planRetries = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly settings: SettingsService,
    private readonly providers: ProviderRegistry,
    /** Quota readers per provider (tests pass their own, so no real CLI is called). */
    private readonly readers: Record<string, Reader> = READERS,
  ) {}

  async list(opts: { stored?: boolean; refresh?: boolean; providerId?: string; timeZone?: string } = {}, now = Date.now()): Promise<ProviderUsage[]> {
    const infos = (await this.providers.list(opts.stored ? 0 : undefined)).filter((p) => p.id !== "mock");
    await Promise.all(
      infos.map((info) => {
        if (opts.stored || (opts.providerId && opts.providerId !== info.id)) return;
        // A paid or slow check only on an explicit request for that provider.
        if (REFRESH[info.id] !== "free") return opts.refresh && opts.providerId === info.id ? this.read(info, now) : undefined;
        const last = this.settings.quota(info.id);
        if (!opts.refresh) {
          const planOnly = PLAN_ONLY.includes(info.id);
          if (last && now - last.checkedAt < (planOnly ? PLAN_FRESH_MS : FRESH_MS)) return;
          const retryAt = this.planRetries.get(info.id);
          if (retryAt !== undefined && now < retryAt) return;
        }
        return this.read(info, now);
      }),
    );
    // The same 7 calendar days as the report.
    const week = slices("7d", opts.timeZone ?? ownTimeZone(), now, null).starts[0]!;
    return infos.map((info) => {
      const local = { last5h: this.store.usageSince(info.id, now - 5 * HOUR), last7d: this.store.usageSince(info.id, week) };
      return { providerId: info.id, label: info.label, refresh: REFRESH[info.id] ?? "none", local, ...this.quotaOf(info, now) };
    });
  }

  /**
   * Tokens per model over a period, in slices of the reader's time, with their API equivalent: the
   * cost the agent reported when it did (Claude Code), otherwise tokens times the public list price
   * of that day.
   */
  report(period: UsagePeriod, timeZone: string, now = Date.now()): UsageReport {
    const { unit, starts } = slices(period, timeZone, now, period === "all" ? this.store.firstUsage(HIDDEN) : null);
    const rows = new Map<string, ModelUsage & { priced: boolean; agent: boolean }>();
    const names = new Map<string, string | null>();
    for (const g of this.store.usageBySlice(starts, now + 1, HIDDEN)) {
      const logged = `${g.providerId}\u0000${g.model ?? ""}`;
      let model = names.get(logged);
      if (model === undefined) names.set(logged, (model = this.exactModel(g.providerId, g.model)));
      const key = `${g.providerId}\u0000${model ?? ""}`;
      const row = rows.get(key) ?? {
        providerId: g.providerId,
        model,
        label: model ? modelLabel(model) : "",
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: null,
        source: null,
        complete: true,
        price: priceOf(model, now),
        savedUsd: null,
        points: [],
        priced: false,
        agent: false,
      };
      rows.set(key, row);
      row.turns += g.turns;
      row.inputTokens += g.inputTokens;
      row.outputTokens += g.outputTokens;
      row.cacheReadTokens += g.cacheReadTokens;
      row.cacheWriteTokens += g.cacheWriteTokens;
      const cost = g.reported ? g.costUsd : estimateCost(model, g, g.day * DAY);
      if (cost === null) row.complete = false;
      else if (g.reported) row.agent = true;
      else row.priced = true;
      row.costUsd = add(row.costUsd, cost);
      row.savedUsd = add(row.savedUsd, cacheSavings(model, g, g.day * DAY));
      // Groups come slice by slice: the same one again is another UTC day, alias or source of cost.
      let point = row.points.at(-1);
      if (point?.slice !== g.slice) row.points.push((point = { slice: g.slice, tokens: 0, costUsd: null }));
      point.tokens += g.inputTokens + g.outputTokens + g.cacheReadTokens + g.cacheWriteTokens;
      point.costUsd = add(point.costUsd, cost);
    }
    const models = [...rows.values()]
      .map(({ priced, agent, ...row }): ModelUsage => ({ ...row, source: agent && priced ? "both" : agent ? "agent" : priced ? "prices" : null }))
      .sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.outputTokens + b.inputTokens - (a.outputTokens + a.inputTokens));
    return { period, unit, starts, agents: this.store.turnsSince(starts[0]!, HIDDEN), models, pricesAsOf: PRICES_AS_OF };
  }

  /** For apps up to 0.5.0. */
  totals(period: UsagePeriod, now = Date.now()): UsageTotals {
    const { starts, agents, models, pricesAsOf } = this.report(period, ownTimeZone(), now);
    return {
      period,
      since: period === "all" ? null : starts[0]!,
      turns: agents.reduce((sum, a) => sum + a.turns, 0),
      costUsd: models.reduce<number | null>((sum, m) => add(sum, m.costUsd), null),
      models,
      pricesAsOf,
    };
  }

  /** Exact model behind a logged name: aliases ("opus") follow what the CLI last reported. */
  private exactModel(providerId: string, model: string | null): string | null {
    if (!model) return null;
    const resolved = this.settings.resolvedModels(providerId)[model];
    return officialModel(resolved ?? model) ?? resolved ?? model;
  }

  private quotaOf(info: ProviderInfo, now: number): Pick<ProviderUsage, "status" | "quota" | "error"> {
    if (!["ready", "checking"].includes(info.availability.state)) return { status: "missing", quota: null };
    if (!REFRESH[info.id]) return { status: "unsupported", quota: null };
    const quota = this.settings.quota(info.id);
    if (PLAN_ONLY.includes(info.id)) return { status: "unsupported", quota: quota && now - quota.checkedAt < PLAN_FRESH_MS ? quota : null };
    const error = this.errors.get(info.id);
    if (quota) return { status: "ok", quota, ...(error ? { error } : {}) };
    if (error) return { status: "error", quota: null, error };
    return { status: "pending", quota: null };
  }

  /** One read per provider at a time. */
  private read(info: ProviderInfo, now: number): Promise<void> {
    const reader = this.readers[info.id];
    if (info.availability.state !== "ready" || !reader) return Promise.resolve();
    const running = this.inflight.get(info.id);
    if (running) return running;
    const command = resolveCommand(info.command ?? "") ?? info.command ?? "";
    const job = reader(command, this.settings)
      .then((quota) => {
        if (quota) {
          this.settings.recordQuota(info.id, quota);
          this.planRetries.delete(info.id);
          this.errors.delete(info.id);
        } else {
          this.errors.set(info.id, "No data");
          if (PLAN_ONLY.includes(info.id)) this.planRetries.set(info.id, now + FRESH_MS);
        }
      })
      .catch((err: unknown) => {
        this.errors.set(info.id, err instanceof Error ? err.message : String(err));
        if (PLAN_ONLY.includes(info.id)) this.planRetries.set(info.id, now + FRESH_MS);
      })
      .finally(() => this.inflight.delete(info.id));
    this.inflight.set(info.id, job);
    return job;
  }
}

/** For a reader whose time zone is not known: that of this machine. */
const ownTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A sum that stays unknown until something is known. */
const add = (sum: number | null, n: number | null) => (n === null ? sum : (sum ?? 0) + n);

const REFRESH: Record<string, ProviderUsage["refresh"]> = {
  codex: "free",
  antigravity: "free",
  cursor: "free",
  "claude-code": "request",
  "mistral-vibe": "slow",
};

export type Reader = (command: string, settings: SettingsService) => Promise<ProviderQuota | null>;

const READERS: Record<string, Reader> = {
  codex: (command) => readCodexQuota({ command, args: ["app-server"] }),
  antigravity: async (command) => {
    const out = await captureOutput(command, ["usage", "--json"], 20_000);
    if (!out) throw new Error("agy usage failed");
    return agyQuota(out);
  },
  cursor: async (command) => {
    const out = await captureOutput(command, ["about", "--format", "json"], 15_000);
    const plan = out === null ? undefined : cursorPlan(out);
    return plan === undefined ? null : { groups: [], plan, checkedAt: Date.now() };
  },
  "claude-code": async (command, settings) => {
    const { quota, model } = await probeClaude(command);
    if (model) settings.recordResolution("claude-code", "haiku", model);
    return quota;
  },
  "mistral-vibe": readVibeQuota,
};

/* ------------------------------------------------------------------ */
/* Antigravity                                                         */
/* ------------------------------------------------------------------ */

const AGY_WINDOWS: Record<string, QuotaWindowKind> = { "5h": "5h", weekly: "week", daily: "day", monthly: "month" };

/** `agy usage --json`: groups of models sharing a 5 hour and a weekly limit (remaining fraction). */
export function agyQuota(json: string, now = Date.now()): ProviderQuota | null {
  let parsed: any;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const groups: QuotaGroup[] = [];
  for (const g of parsed?.command?.data?.groups ?? []) {
    const windows = [];
    for (const b of g?.buckets ?? []) {
      if (typeof b?.remaining_fraction !== "number") continue;
      const reset = typeof b.reset_time === "string" && b.reset_time ? Date.parse(b.reset_time) : NaN;
      windows.push({
        ...(typeof b.window === "string" && b.window ? { id: b.window } : {}),
        kind: AGY_WINDOWS[String(b.window)] ?? ("other" as const),
        usedFraction: Math.min(1, Math.max(0, 1 - b.remaining_fraction)),
        resetsAt: Number.isFinite(reset) ? reset : null,
      });
    }
    windows.sort((a, b) => (a.kind === "5h" ? -1 : b.kind === "5h" ? 1 : 0));
    if (windows.length) groups.push({ name: typeof g.name === "string" ? g.name : null, windows });
  }
  return groups.length ? { groups, plan: null, checkedAt: now } : null;
}

/* ------------------------------------------------------------------ */
/* Cursor                                                              */
/* ------------------------------------------------------------------ */

/** `agent about --format json`: the plan, null when signed out or unknown to Cursor; undefined when the output is something else. */
export function cursorPlan(json: string): string | null | undefined {
  let parsed: { subscriptionTier?: unknown } | null;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  const plan = parsed?.subscriptionTier;
  return typeof plan === "string" && plan.trim() ? plan.trim() : plan === null ? null : undefined;
}

/* ------------------------------------------------------------------ */
/* Claude Code                                                         */
/* ------------------------------------------------------------------ */

/**
 * Claude Code only reports its limits alongside a model request. The check sends the smallest
 * one possible (Haiku, "ok", no tools, not saved as a session) and reads `rate_limit_event`.
 */
async function probeClaude(command: string, timeoutMs = 60_000): Promise<{ quota: ProviderQuota | null; model: string | null }> {
  const cwd = mkdtempSync(join(tmpdir(), "yume-usage-"));
  const args = ["-p", "Reply with: ok", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--max-turns", "1", "--no-session-persistence", "--tools", ""];
  const child = spawnCommand(command, args, { cwd, stdio: ["ignore", "pipe", "ignore"] });
  let quota: ProviderQuota | null = null;
  let model: string | null = null;
  const lines = new LineSplitter((line) => {
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "system" && obj.subtype === "init" && typeof obj.model === "string") model = obj.model;
      if (obj.type === "rate_limit_event") quota = claudeQuota(obj.rate_limit_info, model) ?? quota;
    } catch {
      // not JSON
    }
  });
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => lines.push(d));
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        killTree(child.pid, "SIGKILL");
        reject(new Error("Claude Code did not answer"));
      }, timeoutMs);
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", () => {
        clearTimeout(timer);
        lines.flush();
        resolve();
      });
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  return { quota, model };
}
