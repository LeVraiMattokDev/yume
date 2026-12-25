import { EFFORT_LADDER, type ModelOption } from "@yume/protocol";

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

/** `claude --effort <level>`: every Claude model keeps every level (checked with `CLAUDE_EFFORT` on each one). */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** Orders levels along `EFFORT_LADDER`; unknown ones keep their place after the known ones. */
export function sortEfforts(efforts: string[]): string[] {
  const ladder: readonly string[] = EFFORT_LADDER;
  const rank = (e: string) => (ladder.includes(e) ? ladder.indexOf(e) : ladder.length);
  return [...new Set(efforts)].sort((a, b) => rank(a) - rank(b));
}

/** Levels every model of the list offers (for a "Default model" entry whose real model is unknown). */
export function commonEfforts(models: ModelOption[]): string[] | undefined {
  if (!models.length || models.some((m) => !m.efforts?.length)) return undefined;
  const common = models[0]!.efforts!.filter((e) => models.every((m) => m.efforts!.includes(e)));
  return common.length ? common : undefined;
}

const LEVEL_LABELS: Record<string, string[]> = {
  minimal: ["minimal"],
  low: ["low"],
  medium: ["medium"],
  high: ["high"],
  xhigh: ["xhigh", "extra high", "extra"],
  max: ["max"],
};

/**
 * One entry per model when an agent lists one model per thinking level
 * ("gemini-4-neon-high" / "Gemini Neon (High)", as `agy models` does): the level becomes an effort.
 * Only ids whose label names the same level are grouped, and only when a model has two levels or more.
 */
export function groupEffortVariants(models: ModelOption[]): ModelOption[] {
  const groups = new Map<string, { base: ModelOption; efforts: string[] }>();
  const variantOf = (m: ModelOption) => {
    const match = /^(.+)-(minimal|low|medium|high|xhigh|max)$/.exec(m.id);
    const label = /^(.*\S)\s*\(([^)]+)\)$/.exec(m.label);
    if (!match || !label || !LEVEL_LABELS[match[2]!]!.includes(label[2]!.trim().toLowerCase())) return null;
    return { id: match[1]!, level: match[2]!, label: label[1]! };
  };
  for (const m of models) {
    const v = variantOf(m);
    if (!v) continue;
    const group = groups.get(v.id) ?? { base: { id: v.id, label: v.label, ...(m.hint ? { hint: m.hint } : {}) }, efforts: [] };
    group.efforts.push(v.level);
    groups.set(v.id, group);
  }
  const grouped = new Set([...groups].filter(([, g]) => g.efforts.length > 1).map(([id]) => id));
  const out: ModelOption[] = [];
  const seen = new Set<string>();
  for (const m of models) {
    const v = variantOf(m);
    const id = v && grouped.has(v.id) ? v.id : m.id;
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === m.id) {
      out.push(m);
      continue;
    }
    const g = groups.get(id)!;
    out.push({ ...g.base, efforts: sortEfforts(g.efforts) });
  }
  return out;
}

/** Applies the aliases the CLI resolved ("opus" → "claude-opus-5-6") to a model list. Exact models keep their name. */
export function applyResolutions(models: ModelOption[], resolved: Record<string, string>): ModelOption[] {
  return models.map((m) => {
    const full = resolved[m.id];
    if (!full || full === m.id || m.resolved === m.id) return m;
    return { ...m, label: prettyModelId(full), resolved: full };
  });
}

export function acpModelOption(options: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(options)) return;
  return options.find((o) => o?.id === "model" || o?.category === "model");
}

/** Models announced by an ACP agent in its session response. */
export function acpModels(session: unknown): ModelOption[] {
  const s = session as { models?: { availableModels?: unknown }; configOptions?: unknown } | null;
  const configured = acpModelOption(s?.configOptions)?.options;
  const legacy = s?.models?.availableModels;
  const models = new Map<string, ModelOption>();
  const add = (id: unknown, m: { name?: unknown; description?: unknown; _meta?: { thinking_levels?: unknown } }) => {
    if (typeof id !== "string" || !id) return;
    const name = typeof m.name === "string" && m.name.trim() ? m.name.trim() : prettyModelId(id);
    const text = typeof m.description === "string" ? m.description.trim() : "";
    // Vibe describes a model by its id.
    const hint = /^\S*[-\d]\S*$/.test(text) ? "" : text.slice(0, 60);
    const levels = m._meta?.thinking_levels;
    const efforts = Array.isArray(levels) ? levels.filter((v): v is string => typeof v === "string" && !!v) : [];
    models.set(id, {
      ...models.get(id),
      id,
      label: withVersion(id, name),
      ...(hint ? { hint } : {}),
      ...(efforts.length ? { efforts } : {}),
    });
  };
  if (Array.isArray(configured)) {
    for (const m of configured) if (m) add(m.value, m);
  }
  if (Array.isArray(legacy)) {
    for (const m of legacy) if (m) add(m.modelId, m);
  }
  return [...models.values()];
}
