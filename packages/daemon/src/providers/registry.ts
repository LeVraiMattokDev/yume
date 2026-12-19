import type { ProviderInfo } from "@yume/protocol";
import { ClaudeCodeProvider } from "./claude-code.ts";
import { CodexProvider } from "./codex.ts";
import { MockProvider } from "./mock.ts";
import type { ProcessMode } from "./process.ts";
import type { ProviderAdapter, ProviderDescriptor } from "./types.ts";

/**
 * Providers annoncés mais pas encore branchés. Les ajouter = écrire une sous-classe de CliProvider
 * (arguments + parseur JSON) puis la déclarer dans `createRegistry`.
 */
const PLANNED: ProviderDescriptor[] = [
  { id: "gemini", label: "Gemini CLI", command: "gemini", models: [], defaultModel: null },
  { id: "cursor", label: "Cursor Agent", command: "cursor-agent", models: [], defaultModel: null },
  { id: "antigravity", label: "Antigravity", command: "agy", models: [], defaultModel: null },
];

class PlannedProvider implements ProviderAdapter {
  constructor(readonly descriptor: ProviderDescriptor) {}
  async detect() {
    return { state: "planned" as const };
  }
  async runTurn(): Promise<void> {
    throw new Error(`${this.descriptor.label} n'est pas encore pris en charge par Yume.`);
  }
}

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
  for (const d of PLANNED) registry.register(new PlannedProvider(d));
  if (opts.enableMock) registry.register(new MockProvider());
  return registry;
}
