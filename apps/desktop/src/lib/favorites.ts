import type { FavoriteModel, ModelOption, ProviderInfo } from "@yume/protocol";
import { pickerModel } from "./models.ts";

const matches = (f: FavoriteModel, provider: ProviderInfo, model: ModelOption) => f.providerId === provider.id && pickerModel(provider.models, f.model) === model;

export const isFavorite = (favorites: FavoriteModel[], provider: ProviderInfo, model: ModelOption) => favorites.some((f) => matches(f, provider, model));

/** Pinned models that can run now, in the order they were pinned. The others stay saved and come back with their agent. */
export function favoriteEntries(favorites: FavoriteModel[], providers: ProviderInfo[]): { provider: ProviderInfo; model: ModelOption }[] {
  const entries: { provider: ProviderInfo; model: ModelOption }[] = [];
  for (const f of favorites) {
    const provider = providers.find((p) => p.id === f.providerId && p.availability.state === "ready");
    const model = provider && pickerModel(provider.models, f.model);
    if (model && !entries.some((e) => e.model === model)) entries.push({ provider, model });
  }
  return entries;
}

export function toggleFavorite(favorites: FavoriteModel[], provider: ProviderInfo, model: ModelOption): FavoriteModel[] {
  const others = favorites.filter((f) => !matches(f, provider, model));
  return others.length < favorites.length ? others : [...favorites, { providerId: provider.id, model: model.id }];
}
