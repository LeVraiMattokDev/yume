import { effectiveEffort, findModel, type ExecutionMode, type ModelOption, type ProviderInfo, type Thread } from "@yume/protocol";
import { compactModel } from "@yume/desktop/src/lib/models.ts";
import type { Messages } from "../i18n/index.ts";
import type { NewThread } from "../state/store.ts";

/** What a thread runs with, or what the next one will. */
export interface Choice {
  providerId: string | null;
  model: string | null;
  effort: string | null;
  mode: ExecutionMode;
}

export const choiceOf = (thread: Thread | undefined, next: NewThread): Choice => thread ?? next;

export function modelOf(providers: ProviderInfo[], choice: Choice): { provider: ProviderInfo | undefined; model: ModelOption | undefined } {
  const provider = providers.find((p) => p.id === choice.providerId);
  const id = choice.model || provider?.defaultModel || "";
  return { provider, model: provider && (findModel(provider.models, id) ?? (choice.model ? undefined : provider.models[0])) };
}

export function modelLabel(providers: ProviderInfo[], choice: Choice, t: Messages): string {
  const { provider, model } = modelOf(providers, choice);
  if (!provider) return choice.providerId ?? t.models.picker;
  const name = model?.id === "" ? (model.resolved ? model.hint ?? model.resolved : t.welcome.configured) : model?.label ?? choice.model;
  return name ? compactModel(provider.label, name) : provider.label;
}

/** Null: this model has no effort setting. */
export function effortLabel(providers: ProviderInfo[], choice: Choice, t: Messages): string | null {
  const { model } = modelOf(providers, choice);
  if (!model?.efforts?.length) return null;
  const level = effectiveEffort(choice.effort, model.efforts);
  return level ? (t.effort.levels[level] ?? level) : t.effort.auto;
}
