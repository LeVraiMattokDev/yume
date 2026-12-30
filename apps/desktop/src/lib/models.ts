import { findModel, type ModelOption } from "@yume/protocol";

/** One row per exact id sent on selection, within a single provider. Prefer the catalog entry. */
function rowsById(models: ModelOption[]) {
  const rows = new Map<string, ModelOption>();
  for (const model of models) {
    const id = model.resolved || model.id;
    const previous = rows.get(id);
    if (!previous || (previous.id !== id && model.id === id)) rows.set(id, model);
  }
  return rows;
}

export function pickerModels(models: ModelOption[]): ModelOption[] {
  return [...rowsById(models).values()];
}

/** A saved default or alias should still point to the visible row. */
export function pickerModel(models: ModelOption[], id: string): ModelOption | undefined {
  const selected = findModel(models, id);
  return selected && rowsById(models).get(selected.resolved || selected.id);
}

/**
 * The model name shown next to its agent in the composer. The vendor word the agent's name
 * already says is dropped: "Claude Code" with "Claude Opus 5.5" reads "Opus 5.5".
 * The name stays whole when what is left would not read as a name ("Gemini 4 Neon").
 */
export function compactModel(provider: string, model: string): string {
  const vendor = provider.trim().split(/\s+/)[0] ?? "";
  if (!vendor || !model.toLowerCase().startsWith(`${vendor.toLowerCase()} `)) return model;
  const rest = model.slice(vendor.length).trim();
  return /^\p{L}/u.test(rest) ? rest : model;
}
