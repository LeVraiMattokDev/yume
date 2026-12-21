import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ModelOption } from "@yume/protocol";
import { sortEfforts, versionOf } from "./models.ts";

/*
 * Claude Code keeps the models of the signed-in account in `cache/model-catalog/<account>-cc.json`
 * and refreshes the file itself. Reading it lists new models without a new version of Yume.
 * The format is not documented: anything unexpected gives an empty list, and the aliases remain.
 */

type Catalog = {
  fetchedAt?: unknown;
  catalog?: { config?: { models?: { id?: unknown; name?: unknown; description?: unknown; runtime?: { effort_levels?: unknown } }[] } };
};

function readCatalog(file: string): Catalog | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Catalog;
  } catch {
    return null;
  }
}

/** Models of the catalog fetched last (each account has its own file). */
export function readClaudeCatalog(configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")): ModelOption[] {
  const dir = join(configDir, "cache", "model-catalog");
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith("-cc.json"));
  } catch {
    return [];
  }
  const fetchedAt = (c: Catalog) => (typeof c.fetchedAt === "number" ? c.fetchedAt : 0);
  const [latest] = files
    .map((f) => readCatalog(join(dir, f)))
    .filter((c) => c !== null)
    .sort((a, b) => fetchedAt(b) - fetchedAt(a));
  return latest ? parseClaudeCatalog(latest) : [];
}

export function parseClaudeCatalog(raw: Catalog): ModelOption[] {
  const models = raw.catalog?.config?.models;
  if (!Array.isArray(models)) return [];
  const out: ModelOption[] = [];
  for (const m of models) {
    if (typeof m?.id !== "string" || typeof m.name !== "string" || !m.id || !m.name) continue;
    const levels = m.runtime?.effort_levels;
    const efforts = Array.isArray(levels) ? sortEfforts(levels.filter((e): e is string => typeof e === "string")) : [];
    out.push({
      id: m.id,
      label: /^claude\b/i.test(m.name) ? m.name : `Claude ${m.name}`,
      resolved: m.id,
      ...(typeof m.description === "string" && m.description ? { hint: m.description } : {}),
      ...(efforts.length ? { efforts } : {}),
    });
  }
  return out;
}

/** Highest Opus version of a list. The `opus` alias can stay on an older one for a while after a release. */
export function newestOpus(models: ModelOption[]): string | null {
  const version = (id: string) => versionOf(id) ?? "";
  const [newest] = models
    .map((m) => m.id)
    .filter((id) => id.startsWith("claude-opus-"))
    .sort((a, b) => version(b).localeCompare(version(a), "en", { numeric: true }));
  return newest ?? null;
}

/**
 * Aliases ("opus") and exact models in one list, each model once: an alias becomes a mark on the
 * model it runs. An alias stays an entry of its own when that model is not in the list.
 */
export function mergeAliases(models: ModelOption[]): ModelOption[] {
  const exact = models.filter((m) => m.resolved === m.id);
  if (!exact.length) return models;
  const target = (m: ModelOption) => m.resolved?.replace(/\[[^\]]*\]$/, "");
  const aliases = models.filter((m) => m.resolved !== m.id);
  const listed = new Set(exact.map((m) => m.id));
  return [
    ...exact.map((m) => {
      const alias = aliases.find((a) => target(a) === m.id);
      return alias ? { ...m, alias: alias.id } : m;
    }),
    ...aliases.filter((a) => !listed.has(target(a) ?? "")),
  ];
}
