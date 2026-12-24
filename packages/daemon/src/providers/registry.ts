import { findModel, type ModelOption, type ProviderInfo } from "@yume/protocol";
import type { SettingsService } from "../settings.ts";
import { AntigravityProvider } from "./antigravity.ts";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { CodexProvider } from "./codex.ts";
import { CursorProvider } from "./cursor.ts";
import { GeminiProvider } from "./gemini.ts";
import { MistralVibeProvider } from "./mistral-vibe.ts";
import { MockProvider } from "./mock.ts";
import { applyResolutions, commonEfforts, prettyModelId, withVersion } from "./models.ts";
import type { ProcessMode } from "./process.ts";
import type { ProviderAdapter } from "./types.ts";

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();
  private cache: { at: number; infos: ProviderInfo[] } | null = null;
  private detecting: Promise<ProviderInfo[]> | null = null;
  private settings: SettingsService | null = null;

  /** Enabled providers and the model names learned from the CLIs come from the settings. */
  useSettings(settings: SettingsService) {
    this.settings = settings;
    this.invalidate();
  }

  register(adapter: ProviderAdapter) {
    this.adapters.set(adapter.descriptor.id, adapter);
    this.invalidate();
  }

  get(id: string): ProviderAdapter | undefined {
    return this.adapters.get(id);
  }

  /** Closes what agents keep open after a turn of this thread, or of every thread. */
  async release(threadId?: string): Promise<void> {
    await Promise.all([...this.adapters.values()].map((a) => a.release?.(threadId)));
  }

  /** Forgets the cached detection (after installing a CLI, for example). */
  invalidate() {
    this.cache = null;
    this.detecting = null;
  }

  /** Provider infos with CLI detection (cached for 30 s). */
  async list(): Promise<ProviderInfo[]> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.withSettings(this.cache.infos);
    const pending = this.detecting ??= this.detect();
    try {
      const infos = await pending;
      if (this.detecting !== pending) return this.list();
      this.cache = { at: Date.now(), infos };
      return this.withSettings(infos);
    } finally {
      if (this.detecting === pending) this.detecting = null;
    }
  }

  private detect() {
    return Promise.all(
      [...this.adapters.values()].map(async (a): Promise<ProviderInfo> => {
        const [availability, models] = await Promise.all([a.detect(), a.listModels?.() ?? a.descriptor.models]);
        const { installHint: _hint, ...descriptor } = a.descriptor;
        return { ...descriptor, models, availability, enabled: true };
      }),
    );
  }

  /**
   * Effort levels of a thread's model (null: the provider's default model), from the last detection
   * when there is one, so that starting a turn never waits for every CLI to answer.
   */
  async efforts(providerId: string, model: string | null): Promise<string[] | undefined> {
    const adapter = this.adapters.get(providerId);
    if (!adapter) return undefined;
    let info = this.cache?.infos.find((i) => i.id === providerId);
    if (!info) {
      const listed = await (adapter.listModels?.() ?? adapter.descriptor.models);
      info = { ...adapter.descriptor, models: listed, availability: { state: "planned" }, enabled: true };
    }
    const [{ models }] = this.withSettings([info]) as [ProviderInfo];
    const id = model ?? "";
    const found = findModel(models, id);
    if (found || model !== null) return found?.efforts;
    return findModel(models, adapter.descriptor.defaultModel ?? "")?.efforts;
  }

  /** Applied on every call (cheap): enabled flag, model names and thinking levels learned since the detection. */
  private withSettings(infos: ProviderInfo[]): ProviderInfo[] {
    const settings = this.settings;
    return infos.map((info) => {
      const models = exactModels(
        info.models,
        settings?.offeredModels(info.id) ?? [],
        settings?.resolvedModels(info.id) ?? {},
        settings?.learnedEfforts(info.id) ?? {},
      );
      const shape = this.adapters.get(info.id)?.shapeModels;
      return { ...info, enabled: settings ? settings.isEnabled(info.id) : true, models: shape ? shape(models) : models };
    });
  }
}

/**
 * Model list shown to the user: the CLI's own list, plus models announced over ACP, with the
 * version in every label. "Default" entries show the model the CLI actually used as their hint.
 * Effort levels: the CLI's own, else the levels an ACP session offered for that model. The default
 * model takes the levels of the model it ran last, else the levels every listed model shares.
 */
export function exactModels(
  listed: ModelOption[],
  offered: ModelOption[],
  resolved: Record<string, string>,
  learned: Record<string, string[]> = {},
): ModelOption[] {
  const byId = new Map<string, ModelOption>();
  for (const m of [...listed, ...offered]) if (!byId.has(m.id)) byId.set(m.id, m);
  const withEfforts = (m: ModelOption, fallback?: string[]): ModelOption => {
    const efforts = m.efforts ?? learned[m.id] ?? fallback;
    const { efforts: _drop, ...rest } = m;
    return efforts?.length ? { ...rest, efforts } : rest;
  };
  const models = applyResolutions(
    [...byId.values()].filter((m) => m.id !== ""),
    resolved,
  ).map((m) => withEfforts(m.resolved ? m : { ...m, label: withVersion(m.id, m.label) }));
  const fallback = byId.get("");
  if (!fallback) return models;
  const used = resolved[""];
  const usedEfforts = used ? models.find((m) => m.id === used || m.resolved === used)?.efforts : undefined;
  const entry = used ? { ...fallback, hint: prettyModelId(used), resolved: used } : fallback;
  return [withEfforts(entry, usedEfforts ?? commonEfforts(models)), ...models];
}

export function createRegistry(opts: { processMode: ProcessMode; enableMock: boolean }): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register(new ClaudeCodeProvider(opts.processMode));
  registry.register(new CodexProvider(opts.processMode));
  registry.register(new GeminiProvider(opts.processMode));
  registry.register(new CursorProvider(opts.processMode));
  registry.register(new AntigravityProvider(opts.processMode));
  registry.register(new MistralVibeProvider());
  if (opts.enableMock) registry.register(new MockProvider());
  return registry;
}
