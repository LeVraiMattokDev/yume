import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { DEFAULT_MODEL_RULES, type ModelOption, type ProviderQuota, type Settings } from "@yume/protocol";
import type { Store } from "./store.ts";
import { RpcError } from "./turns.ts";

const DEFAULTS: Settings = {
  enabledProviders: null,
  defaultProviderId: null,
  defaultMode: "approval-required",
  defaultEffort: null,
  scratchDir: null,
  shareContext: true,
  replySuggestions: true,
  autoCompact: true,
  crossProvider: true,
  modelRules: DEFAULT_MODEL_RULES,
  favoriteModels: [],
  bakus: false,
  prompts: [],
};

/**
 * Daemon settings and the small caches that go with them, all in the `settings` table:
 * - `settings`: what the user chose (Settings panel);
 * - `models.resolved.<provider>`: alias → full model id last reported by the CLI;
 * - `models.offered.<provider>`: models an ACP agent announced;
 * - `models.efforts.<provider>`: thinking levels an ACP agent offered, per model;
 * - `quota.<provider>`: last subscription limits read;
 * - `quota.scopes.<provider>`: names learned for the limits some models have to themselves.
 */
export class SettingsService {
  private onChange: ((settings: Settings) => void) | null = null;
  private onModels: (() => void) | null = null;
  private cached: Settings | null = null;

  constructor(private readonly store: Store) {
    // A new install starts in Ask. One that already ran threads keeps Auto-edit, its default until
    // now; either way the mode is saved, so it never changes under the user afterwards.
    const saved = store.getSetting<Partial<Settings>>("settings");
    if (!saved?.defaultMode) {
      const used = store.hasThreads();
      const next: Partial<Settings> = { ...saved, defaultMode: used ? "auto-accept-edits" : "approval-required" };
      store.setSetting("settings", next);
      this.cached = { ...DEFAULTS, ...next };
    } else {
      this.cached = { ...DEFAULTS, ...saved };
    }
  }

  listen(handlers: { settings: (settings: Settings) => void; models: () => void }) {
    this.onChange = handlers.settings;
    this.onModels = handlers.models;
  }

  get(): Settings {
    if (!this.cached) {
      this.cached = { ...DEFAULTS, ...(this.store.getSetting<Partial<Settings>>("settings") ?? {}) };
    }
    return { ...this.cached };
  }

  update(patch: Partial<Settings>): Settings {
    const next = { ...this.get() };
    if (patch.enabledProviders !== undefined) next.enabledProviders = patch.enabledProviders ? [...new Set(patch.enabledProviders)] : null;
    if (patch.defaultProviderId !== undefined) {
      next.defaultProviderId = patch.defaultProviderId;
      next.defaultModelId = null;
    }
    if (patch.defaultModelId !== undefined) next.defaultModelId = patch.defaultModelId;
    if (patch.mobileModel !== undefined) next.mobileModel = patch.mobileModel;
    if (patch.defaultMode !== undefined) next.defaultMode = patch.defaultMode;
    if (patch.defaultEffort !== undefined) next.defaultEffort = patch.defaultEffort;
    if (patch.scratchDir !== undefined) next.scratchDir = patch.scratchDir === null ? null : checkDir(patch.scratchDir);
    if (patch.shareContext !== undefined) next.shareContext = patch.shareContext;
    if (patch.replySuggestions !== undefined) next.replySuggestions = patch.replySuggestions;
    if (patch.autoCompact !== undefined) next.autoCompact = patch.autoCompact;
    if (patch.crossProvider !== undefined) next.crossProvider = patch.crossProvider;
    if (patch.modelRules !== undefined) next.modelRules = patch.modelRules;
    if (patch.favoriteModels !== undefined) next.favoriteModels = patch.favoriteModels;
    if (patch.bakus !== undefined) next.bakus = patch.bakus;
    if (patch.prompts !== undefined) next.prompts = patch.prompts;
    this.store.setSetting("settings", next);
    this.cached = { ...next };
    this.onChange?.(next);
    return next;
  }

  /** Folder of threads without a project. */
  scratchDir(): string {
    return this.get().scratchDir ?? homedir();
  }

  isEnabled(providerId: string): boolean {
    const enabled = this.get().enabledProviders;
    return !enabled || enabled.includes(providerId);
  }

  /* Model names */

  resolvedModels(providerId: string): Record<string, string> {
    return this.store.getSetting<Record<string, string>>(`models.resolved.${providerId}`) ?? {};
  }

  /** The CLI ran `alias` as `full`: remember it so the label shows the exact version. */
  recordResolution(providerId: string, alias: string, full: string) {
    const map = this.resolvedModels(providerId);
    if (map[alias] === full) return;
    this.store.setSetting(`models.resolved.${providerId}`, { ...map, [alias]: full });
    this.onModels?.();
  }

  offeredModels(providerId: string): ModelOption[] {
    return this.store.getSetting<ModelOption[]>(`models.offered.${providerId}`) ?? [];
  }

  recordOfferedModels(providerId: string, models: ModelOption[]) {
    if (!models.length) return;
    if (JSON.stringify(this.offeredModels(providerId)) === JSON.stringify(models)) return;
    this.store.setSetting(`models.offered.${providerId}`, models);
    this.onModels?.();
  }

  /** Thinking levels an ACP agent offered per model ("" for its default model); empty: none. */
  learnedEfforts(providerId: string): Record<string, string[]> {
    return this.store.getSetting<Record<string, string[]>>(`models.efforts.${providerId}`) ?? {};
  }

  recordEfforts(providerId: string, model: string, efforts: string[]) {
    const map = this.learnedEfforts(providerId);
    if (JSON.stringify(map[model]) === JSON.stringify(efforts)) return;
    this.store.setSetting(`models.efforts.${providerId}`, { ...map, [model]: efforts });
    this.onModels?.();
  }

  /* Quotas */

  quota(providerId: string): ProviderQuota | null {
    return this.store.getSetting<ProviderQuota>(`quota.${providerId}`) ?? null;
  }

  recordQuota(providerId: string, quota: ProviderQuota) {
    const names = this.scopeNames(providerId, quota);
    const groups = quota.groups.map((g) => ({
      ...g,
      windows: g.windows.map((w) => (w.scope ? { ...w, scope: { ...w.scope, name: names[w.scope.id]?.join(", ") ?? null } } : w)),
    }));
    this.store.setSetting(`quota.${providerId}`, { ...quota, groups });
  }

  /** Models seen on each limit, by id, with the ones this reading brings: several can share a limit. */
  private scopeNames(providerId: string, quota: ProviderQuota): Record<string, string[]> {
    const key = `quota.scopes.${providerId}`;
    const names = this.store.getSetting<Record<string, string[]>>(key) ?? {};
    for (const { scope } of quota.groups.flatMap((g) => g.windows)) {
      if (!scope?.name || names[scope.id]?.includes(scope.name)) continue;
      names[scope.id] = [...(names[scope.id] ?? []), scope.name].sort();
      this.store.setSetting(key, names);
    }
    return names;
  }
}

/** Absolute path of an existing folder, from what the user typed or pasted (`~`, quotes of "Copy as path"). */
export function checkDir(input: string): string {
  const trimmed = input.trim().replace(/^"(.+)"$/, "$1");
  const expanded = trimmed === "~" ? homedir() : trimmed.startsWith("~/") || trimmed.startsWith("~\\") ? resolve(homedir(), trimmed.slice(2)) : trimmed;
  if (!isAbsolute(expanded)) throw new RpcError("bad_request", "Use an absolute path");
  try {
    if (!statSync(expanded).isDirectory()) throw new Error();
  } catch {
    throw new RpcError("bad_request", `Folder not found: ${expanded}`);
  }
  return resolve(expanded);
}
