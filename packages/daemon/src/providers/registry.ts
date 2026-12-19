import type { ModelOption, ProviderInfo } from "@yume/protocol";
import type { SettingsService } from "../settings.ts";
import { AntigravityProvider } from "./antigravity.ts";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { CodexProvider } from "./codex.ts";
import { CursorProvider } from "./cursor.ts";
import { GeminiProvider } from "./gemini.ts";
import { MockProvider } from "./mock.ts";
import { applyResolutions, prettyModelId, withVersion } from "./models.ts";
import type { ProcessMode } from "./process.ts";
import type { ProviderAdapter } from "./types.ts";

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();
  private cache: { at: number; infos: ProviderInfo[] } | null = null;
  private settings: SettingsService | null = null;

  /** Enabled providers and the model names learned from the CLIs come from the settings. */
  useSettings(settings: SettingsService) {
    this.settings = settings;
    this.cache = null;
  }

  register(adapter: ProviderAdapter) {
    this.adapters.set(adapter.descriptor.id, adapter);
    this.cache = null;
  }

  get(id: string): ProviderAdapter | undefined {
    return this.adapters.get(id);
  }

  /** Forgets the cached detection (after installing a CLI, for example). */
  invalidate() {
    this.cache = null;
  }

  /** Provider infos with CLI detection (cached for 30 s). */
  async list(): Promise<ProviderInfo[]> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.withSettings(this.cache.infos);
    const infos = await Promise.all(
      [...this.adapters.values()].map(async (a): Promise<ProviderInfo> => {
        const [availability, models] = await Promise.all([a.detect(), a.listModels?.() ?? a.descriptor.models]);
        const { installHint: _hint, ...descriptor } = a.descriptor;
        return { ...descriptor, models, availability, enabled: true };
      }),
    );
    this.cache = { at: Date.now(), infos };
    return this.withSettings(infos);
  }

  /** Applied on every call (cheap): enabled flag and model names learned since the detection. */
  private withSettings(infos: ProviderInfo[]): ProviderInfo[] {
    const settings = this.settings;
    return infos.map((info) => ({
      ...info,
      enabled: settings ? settings.isEnabled(info.id) : true,
      models: exactModels(info.models, settings?.offeredModels(info.id) ?? [], settings?.resolvedModels(info.id) ?? {}),
    }));
  }
}

/**
 * Model list shown to the user: the CLI's own list, plus models announced over ACP, with the
 * version in every label. "Default" entries show the model the CLI actually used as their hint.
 */
export function exactModels(listed: ModelOption[], offered: ModelOption[], resolved: Record<string, string>): ModelOption[] {
  const byId = new Map<string, ModelOption>();
  for (const m of [...listed, ...offered]) if (!byId.has(m.id)) byId.set(m.id, m);
  const models = applyResolutions(
    [...byId.values()].filter((m) => m.id !== ""),
    resolved,
  ).map((m) => (m.resolved ? m : { ...m, label: withVersion(m.id, m.label) }));
  const fallback = byId.get("");
  if (!fallback) return models;
  const used = resolved[""];
  return [used ? { ...fallback, hint: prettyModelId(used), resolved: used } : fallback, ...models];
}

export function createRegistry(opts: { processMode: ProcessMode; enableMock: boolean }): ProviderRegistry {
  const registry = new ProviderRegistry();
  registry.register(new ClaudeCodeProvider(opts.processMode));
  registry.register(new CodexProvider(opts.processMode));
  registry.register(new GeminiProvider(opts.processMode));
  registry.register(new CursorProvider(opts.processMode));
  registry.register(new AntigravityProvider(opts.processMode));
  if (opts.enableMock) registry.register(new MockProvider());
  return registry;
}
