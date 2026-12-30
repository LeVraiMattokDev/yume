import { findModel, type ModelOption, type ProviderAvailability, type ProviderInfo } from "@yume/protocol";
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
import type { ProviderAdapter, ProviderDescriptor } from "./types.ts";

const CHECK_EVERY_MS = 30_000;
/** How long the list waits for the agents that still have to answer. */
const PATIENCE_MS = 3000;

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();
  /** What each agent answered last; `at` 0: to be asked again. */
  private readonly known = new Map<string, { info: ProviderInfo; at: number }>();
  private readonly checks = new Map<string, Promise<void>>();
  /** Agents listed as being checked. */
  private readonly awaited = new Set<string>();
  private readonly askedModels = new Set<string>();
  private settings: SettingsService | null = null;
  /** An agent is not what the last list said. */
  onChange: () => void = () => {};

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

  /** Has every agent asked again (after installing a CLI, for example). */
  invalidate() {
    this.checks.clear();
    for (const last of this.known.values()) last.at = 0;
  }

  /**
   * Every agent, with what is known of its CLI: the last answer stands while it is asked again. A first
   * answer is worth a short wait, except from an agent that has to start for it; `patienceMs` waits for
   * them all. Past it, an agent never heard of is listed as being checked, and `onChange` follows.
   */
  async list(patienceMs?: number): Promise<ProviderInfo[]> {
    const adapters = [...this.adapters.values()];
    const asked = adapters.filter((a) => !this.known.get(a.descriptor.id)?.at && (patienceMs !== undefined || !a.checkEveryMs));
    const checks = adapters.map((a) => [a, this.check(a)] as const);
    if (asked.length) {
      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise((resolve) => (timer = setTimeout(resolve, patienceMs ?? PATIENCE_MS)));
      await Promise.race([Promise.all(checks.filter(([a]) => asked.includes(a)).map(([, check]) => check)), patience]);
      clearTimeout(timer);
    }
    return this.withSettings(
      adapters.map(({ descriptor }) => {
        const known = this.known.get(descriptor.id);
        if (known) return known.info;
        this.awaited.add(descriptor.id);
        return infoOf(descriptor, { state: "checking" });
      }),
    );
  }

  private check(adapter: ProviderAdapter): Promise<void> {
    const { id } = adapter.descriptor;
    const running = this.checks.get(id);
    if (running) return running;
    const last = this.known.get(id);
    if (last && Date.now() - last.at < (adapter.checkEveryMs ?? CHECK_EVERY_MS)) return Promise.resolve();
    const check = detect(adapter).then((info) => {
      // Asked again meanwhile: this answer may already be wrong.
      if (this.checks.get(id) !== check) return;
      this.checks.delete(id);
      this.known.set(id, { info, at: Date.now() });
      if (info.availability.state === "ready") this.askModels(adapter).catch(() => {});
      if (this.awaited.delete(id) || (last && JSON.stringify(last.info) !== JSON.stringify(info))) this.onChange();
    });
    this.checks.set(id, check);
    return check;
  }

  /** Once, as long as no session told them: a model can then be picked before the first message. */
  private async askModels(adapter: ProviderAdapter) {
    const { settings } = this;
    const { id } = adapter.descriptor;
    if (!adapter.askModels || !settings || settings.offeredModels(id).length || this.askedModels.has(id)) return;
    this.askedModels.add(id);
    const { models, used } = await adapter.askModels();
    settings.recordOfferedModels(id, models);
    if (used) settings.recordResolution(id, "", used);
  }

  /**
   * Effort levels of a thread's model (null: the provider's default model), from the last detection
   * when there is one, so that starting a turn never waits for its CLI to answer.
   */
  /** Use the same learned catalog as the picker without probing other agents. */
  catalog(id: string): ModelOption[] {
    const adapter = this.get(id);
    if (!adapter) return [];
    const info = this.known.get(id)?.info ?? infoOf(adapter.descriptor, { state: "checking" });
    return this.withSettings([info])[0]?.models ?? [];
  }

  async efforts(providerId: string, model: string | null): Promise<string[] | undefined> {
    const adapter = this.adapters.get(providerId);
    if (!adapter) return undefined;
    const info = this.known.get(providerId)?.info ?? infoOf(adapter.descriptor, { state: "checking" }, await adapter.listModels?.());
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

async function detect(adapter: ProviderAdapter): Promise<ProviderInfo> {
  const failed = (err: Error): ProviderAvailability => ({ state: "unavailable", reason: err.message });
  const [availability, models] = await Promise.all([adapter.detect().catch(failed), adapter.listModels?.().catch(() => undefined)]);
  return infoOf(adapter.descriptor, availability, models);
}

function infoOf({ installHint: _hint, ...descriptor }: ProviderDescriptor, availability: ProviderAvailability, models = descriptor.models): ProviderInfo {
  return { ...descriptor, models, availability, enabled: true };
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
  const used = fallback.resolved ?? resolved[""];
  const same = used ? models.find((m) => m.id === used || m.resolved === used) : undefined;
  const entry = used ? { ...fallback, hint: same?.label ?? prettyModelId(used), resolved: used } : fallback;
  return [withEfforts(entry, same?.efforts ?? commonEfforts(models)), ...models];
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
