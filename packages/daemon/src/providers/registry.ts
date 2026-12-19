import type { ProviderInfo } from "@yume/protocol";
import { AntigravityProvider } from "./antigravity.ts";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { CodexProvider } from "./codex.ts";
import { CursorProvider } from "./cursor.ts";
import { GeminiProvider } from "./gemini.ts";
import { MockProvider } from "./mock.ts";
import type { ProcessMode } from "./process.ts";
import type { ProviderAdapter } from "./types.ts";

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();
  private cache: { at: number; infos: ProviderInfo[] } | null = null;

  register(adapter: ProviderAdapter) {
    this.adapters.set(adapter.descriptor.id, adapter);
    this.cache = null;
  }

  get(id: string): ProviderAdapter | undefined {
    return this.adapters.get(id);
  }

  /** Oublie la détection en cache (après installation d'un CLI, par exemple). */
  invalidate() {
    this.cache = null;
  }

  /** Infos des providers avec détection des CLI (mise en cache 30 s). */
  async list(): Promise<ProviderInfo[]> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.infos;
    const infos = await Promise.all(
      [...this.adapters.values()].map(async (a): Promise<ProviderInfo> => {
        const [availability, models] = await Promise.all([a.detect(), a.listModels?.() ?? a.descriptor.models]);
        return { ...a.descriptor, models, availability };
      }),
    );
    this.cache = { at: Date.now(), infos };
    return infos;
  }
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
