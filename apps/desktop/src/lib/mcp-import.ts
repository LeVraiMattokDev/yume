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
    const name = typeof data.name === "string" && data.name ? data.name : single.type === "stdio" ? single.command.split(/[\\/]/).pop()! : new URL(single.url).hostname;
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
