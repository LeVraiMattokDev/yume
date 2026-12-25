import type { McpTransportConfig } from "@yume/protocol";

export interface ImportedServer {
  name: string;
  transport: McpTransportConfig;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function strings(v: unknown): Record<string, string> | undefined {
  if (!isObject(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") out[k] = String(x);
  return Object.keys(out).length ? out : undefined;
}

function transportOf(entry: Json): McpTransportConfig | null {
  if (typeof entry.command === "string" && entry.command.trim()) {
    const args = Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === "string") : undefined;
    const t: McpTransportConfig = { type: "stdio", command: entry.command.trim() };
    if (args?.length) t.args = args;
    const env = strings(entry.env);
    if (env) t.env = env;
    if (typeof entry.cwd === "string" && entry.cwd) t.cwd = entry.cwd;
    return t;
  }
  const url = typeof entry.url === "string" ? entry.url : typeof entry.serverUrl === "string" ? entry.serverUrl : null;
  if (url) {
    try {
      new URL(url);
    } catch {
      return null;
    }
    const t: McpTransportConfig = { type: "http", url };
    const headers = strings(entry.headers);
    if (headers) t.headers = headers;
    return t;
  }
  return null;
}

/** The name, with a number when another server has it. */
export function freeName(name: string, taken: readonly string[]): string {
  let free = name;
  for (let n = 2; taken.includes(free); n++) free = `${name} ${n}`;
  return free;
}

/** Programs that run the server their arguments name. */
const RUNNERS = /^(npx|npm|pnpm|pnpx|yarn|bunx?|node|deno|tsx|uvx?|pipx|py|python[\d.]*|docker|podman|cmd)$/i;
/** Words that name no server: the folder or the package before them does. */
const VAGUE = /^(index|main|server|run|start|cli|bin|build|dist|src|mcp|mcp-server)$/i;

/** A name for a server that was given none: its site, its package or its script, not the program that runs it. */
export function nameFor(t: McpTransportConfig): string {
  if (t.type === "http") return new URL(t.url).hostname;
  const words = (path: string) =>
    path
      .split(/[\\/]/)
      .map((word) => word.replace(/^@/, "").replace(/@.*$/, "").replace(/\.(exe|cmd|bat|jar|sh|py|[cm]?[jt]s)$/i, ""))
      .filter(Boolean);
  const program = words(t.command).at(-1) ?? t.command;
  const args = (t.args ?? []).filter((a) => !a.startsWith("-"));
  // An option's value comes before the package too: the name of a variable is the usual one.
  const target = RUNNERS.test(program) ? (args.find((a) => /[-./\\_]/.test(a) && !/^[A-Z\d_]+(=|$)/.test(a)) ?? args.at(-1)) : undefined;
  const path = target ? words(target) : [program];
  const word = path.findLast((w) => !VAGUE.test(w)) ?? path.at(-1) ?? program;
  // A bridge to a remote server: its site tells which.
  const site = word === "mcp-remote" && args.find((a) => /^https?:/.test(a));
  if (site) return new URL(site).hostname;
  return (word.replace(/^(mcp[-_])?(server[-_])?/i, "").replace(/[-_]mcp([-_]server)?$/i, "") || word).slice(0, 80);
}

/**
 * Servers from a pasted JSON config: `{ "mcpServers": { name: {...} } }` (Claude, Cursor),
 * `{ "servers": {...} }` (VS Code), a bare `{ name: {...} }` map, a lone `"name": {...}` entry,
 * or one server object. Throws a short message when nothing usable is found.
 */
export function parseMcpJson(text: string): ImportedServer[] {
  const raw = text.trim();
  if (!raw) throw new Error("empty");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    try {
      // A fragment copied out of a larger file: `"name": { ... }`.
      data = JSON.parse(`{${raw.replace(/,\s*$/, "")}}`);
    } catch {
      throw new Error("json");
    }
  }
  if (!isObject(data)) throw new Error("json");
  const single = transportOf(data);
  if (single) {
    const name = typeof data.name === "string" && data.name ? data.name : nameFor(single);
    return [{ name: name.slice(0, 80), transport: single }];
  }
  const map = isObject(data.mcpServers) ? data.mcpServers : isObject(data.servers) ? data.servers : data;
  const out: ImportedServer[] = [];
  for (const [name, entry] of Object.entries(map)) {
    if (!isObject(entry)) continue;
    const transport = transportOf(entry);
    if (transport && name.trim()) out.push({ name: name.trim().slice(0, 80), transport });
  }
  if (!out.length) throw new Error("none");
  return out;
}
