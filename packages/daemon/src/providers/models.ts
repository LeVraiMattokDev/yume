import type { ModelOption } from "@yume/protocol";

/**
 * Exact model names with their version.
 *
 * CLIs often take aliases ("opus") or print short labels ("Gemini Neon (High)"). The real model
 * behind an alias is known once the CLI reports it (Claude Code `init` event, ACP session), so the
 * daemon remembers it and labels follow new versions on their own ("Claude Opus 5.6").
 */

/** "claude-opus-5-5" → "Claude Opus 5.5", "gpt-6.3-astra" → "GPT 6.3 Astra", date suffixes dropped. */
export function prettyModelId(id: string): string {
  const tokens = id
    .replace(/^models\//, "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    // Release dates ("20261001") are not part of the name.
    .filter((t) => !/^\d{8}$/.test(t));
  const out: string[] = [];
  for (const token of tokens) {
    const prev = out[out.length - 1];
    // Consecutive numbers form one version: "5", "5" → "5.5".
    if (/^\d+$/.test(token) && prev && /^\d+(\.\d+)*$/.test(prev)) {
      out[out.length - 1] = `${prev}.${token}`;
      continue;
    }
    out.push(word(token));
  }
  return out.join(" ");
}

const UPPER = new Set(["gpt", "ai"]);

function word(token: string): string {
  if (/^\d/.test(token)) return token;
  if (UPPER.has(token.toLowerCase())) return token.toUpperCase();
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/** First version number found in a model id ("gemini-4-neon-high" → "4", "claude-opus-5-5" → "5.5"). */
export function versionOf(id: string): string | null {
  const m = /(?:^|[-_])(\d+(?:[.-]\d+)*)(?=[-_]|$)/.exec(id.replace(/[-_]\d{8}$/, ""));
  return m ? m[1]!.replace(/-/g, ".") : null;
}

/**
 * Adds the version to a label that lacks one, from the model id:
 * ("gemini-4-neon-high", "Gemini Neon (High)") → "Gemini 4 Neon (High)".
 */
export function withVersion(id: string, label: string): string {
  if (/\d/.test(label)) return label;
  const version = versionOf(id);
  if (!version) return label;
  const space = label.indexOf(" ");
  return space === -1 ? `${label} ${version}` : `${label.slice(0, space)} ${version}${label.slice(space)}`;
}

/** Claude Code aliases, with the model each one pointed to when this version of Yume was built. */
export const CLAUDE_ALIASES: { alias: string; fallback: string; hint?: string }[] = [
  { alias: "fable", fallback: "claude-fable-5-2" },
  { alias: "opus", fallback: "claude-opus-5-5", hint: "Most capable" },
  { alias: "sonnet", fallback: "claude-sonnet-5-5", hint: "Balanced" },
  { alias: "haiku", fallback: "claude-haiku-5-5", hint: "Fast" },
];

/** Applies the aliases the CLI resolved ("opus" → "claude-opus-5-6") to a model list. */
export function applyResolutions(models: ModelOption[], resolved: Record<string, string>): ModelOption[] {
  return models.map((m) => {
    const full = resolved[m.id];
    if (!full || full === m.id) return m;
    return { ...m, label: prettyModelId(full), resolved: full };
  });
}

/** Models announced by an ACP agent in `session/new` (`models.availableModels`). */
export function acpModels(session: unknown): ModelOption[] {
  const models = (session as { models?: { availableModels?: unknown } } | null)?.models?.availableModels;
  if (!Array.isArray(models)) return [];
  const out: ModelOption[] = [];
  for (const m of models as { modelId?: unknown; name?: unknown; description?: unknown }[]) {
    if (typeof m?.modelId !== "string" || !m.modelId) continue;
    const name = typeof m.name === "string" && m.name.trim() ? m.name.trim() : prettyModelId(m.modelId);
    out.push({
      id: m.modelId,
      label: withVersion(m.modelId, name),
      ...(typeof m.description === "string" && m.description.trim() ? { hint: m.description.trim().slice(0, 60) } : {}),
    });
  }
  return out;
}
