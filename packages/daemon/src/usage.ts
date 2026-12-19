import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderInfo, ProviderQuota, ProviderUsage, QuotaGroup, QuotaWindowKind } from "@yume/protocol";
import spawn from "cross-spawn";
import { claudeQuota } from "./providers/claude-code.ts";
import { readCodexQuota } from "./providers/codex-app-server.ts";
import { captureOutput, childEnv, killTree, LineSplitter, resolveCommand } from "./providers/process.ts";
import type { ProviderRegistry } from "./providers/registry.ts";
import type { SettingsService } from "./settings.ts";
import type { Store } from "./store.ts";

const HOUR = 3_600_000;
/** Free reads are reused for this long unless the user asks for a refresh. */
const FRESH_MS = 60_000;

/**
 * Subscription usage per provider, from what each CLI really exposes:
 * - Codex: `account/rateLimits/read` on `codex app-server` (free, no model request);
 * - Antigravity: `agy usage --json` (free);
 * - Claude Code: `rate_limit_event` seen during turns; a check sends a tiny Haiku request;
 * - Gemini CLI, Cursor Agent: no quota exposed, only what Yume counted locally.
 * Numbers are never estimated: without data, the status says so.
 */
export class UsageService {
  private inflight = new Map<string, Promise<void>>();
  private errors = new Map<string, string>();

  constructor(
    private readonly store: Store,
    private readonly settings: SettingsService,
    private readonly providers: ProviderRegistry,
    /** Quota readers per provider (tests pass their own, so no real CLI is called). */
    private readonly readers: Record<string, Reader> = READERS,
  ) {}

  async list(opts: { refresh?: boolean; providerId?: string } = {}): Promise<ProviderUsage[]> {
    const infos = (await this.providers.list()).filter((p) => p.id !== "mock");
    await Promise.all(
      infos.map((info) => {
        if (opts.providerId && opts.providerId !== info.id) return;
        const paid = info.id === "claude-code";
        // A paid check (Claude) only on an explicit request for that provider.
        if (paid && !(opts.refresh && opts.providerId === info.id)) return;
        const last = this.settings.quota(info.id);
        if (!paid && !opts.refresh && last && Date.now() - last.checkedAt < FRESH_MS) return;
        return this.read(info);
      }),
    );
    return infos.map((info) => this.describe(info));
  }

  private describe(info: ProviderInfo): ProviderUsage {
    const now = Date.now();
    const kind = REFRESH[info.id] ?? "none";
    const local = { last5h: this.store.usageSince(info.id, now - 5 * HOUR), last7d: this.store.usageSince(info.id, now - 7 * 24 * HOUR) };
    const base = { providerId: info.id, label: info.label, refresh: kind, local };
    if (info.availability.state !== "ready") return { ...base, status: "missing", quota: null };
    if (kind === "none") return { ...base, status: "unsupported", quota: null };
    const quota = this.settings.quota(info.id);
    const error = this.errors.get(info.id);
    if (quota) return { ...base, status: "ok", quota, ...(error ? { error } : {}) };
    if (error) return { ...base, status: "error", quota: null, error };
    return { ...base, status: "pending", quota: null };
  }

  /** One read per provider at a time. */
  private read(info: ProviderInfo): Promise<void> {
    const reader = this.readers[info.id];
    if (info.availability.state !== "ready" || !reader) return Promise.resolve();
    const running = this.inflight.get(info.id);
    if (running) return running;
    const command = resolveCommand(info.command ?? "") ?? info.command ?? "";
    const job = reader(command, this.settings)
      .then((quota) => {
        if (quota) this.settings.recordQuota(info.id, quota);
        this.errors.delete(info.id);
        if (!quota) this.errors.set(info.id, "No data");
      })
      .catch((err: unknown) => {
        this.errors.set(info.id, err instanceof Error ? err.message : String(err));
      })
      .finally(() => this.inflight.delete(info.id));
    this.inflight.set(info.id, job);
    return job;
  }
}

const REFRESH: Record<string, ProviderUsage["refresh"]> = {
  codex: "free",
  antigravity: "free",
  "claude-code": "request",
};

export type Reader = (command: string, settings: SettingsService) => Promise<ProviderQuota | null>;

const READERS: Record<string, Reader> = {
  codex: (command) => readCodexQuota({ command, args: ["app-server"] }),
  antigravity: async (command) => {
    const out = await captureOutput(command, ["usage", "--json"], 20_000);
    if (!out) throw new Error("agy usage failed");
    return agyQuota(out);
  },
  "claude-code": async (command, settings) => {
    const { quota, model } = await probeClaude(command);
    if (model) settings.recordResolution("claude-code", "haiku", model);
    return quota;
  },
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
/* Claude Code                                                         */
/* ------------------------------------------------------------------ */

/**
 * Claude Code only reports its limits alongside a model request. The check sends the smallest
 * one possible (Haiku, "ok", no tools, not saved as a session) and reads `rate_limit_event`.
 */
async function probeClaude(command: string, timeoutMs = 60_000): Promise<{ quota: ProviderQuota | null; model: string | null }> {
  const cwd = mkdtempSync(join(tmpdir(), "yume-usage-"));
  const args = ["-p", "Reply with: ok", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--max-turns", "1", "--no-session-persistence", "--tools", ""];
  const child = spawn(command, args, { cwd, env: childEnv(), stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  let quota: ProviderQuota | null = null;
  let model: string | null = null;
  const lines = new LineSplitter((line) => {
    try {
      const obj = JSON.parse(line) as Record<string, any>;
      if (obj.type === "system" && obj.subtype === "init" && typeof obj.model === "string") model = obj.model;
      if (obj.type === "rate_limit_event") quota = claudeQuota(obj.rate_limit_info) ?? quota;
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
