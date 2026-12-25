import { STATUS_CODES } from "node:http";
import { SdkHttpError } from "@modelcontextprotocol/client";

const NAMES_ERROR = /^(\w*error|fatal|npm err)/i;

/** What a server said before it stopped: the error it names, without its trace, else its last lines. */
export function lastWords(said: string): string {
  // Some lines of npm hold nothing but the code of the error.
  const lines = said.split(/\r?\n/).filter((line) => line.trim() && !/^npm \S+ \w+\s*$/.test(line));
  let at = lines.findLastIndex((line) => NAMES_ERROR.test(line));
  if (at < 0) return lines.slice(-3).join("\n");
  while (at > 0 && NAMES_ERROR.test(lines[at - 1]!)) at--;
  const trace = lines.findIndex((line, i) => i > at && /^\s+at /.test(line));
  return lines.slice(at, trace < 0 ? at + 3 : Math.min(trace, at + 3)).join("\n");
}

/** Why a site did not connect: `fetch` keeps the reason one level down. */
export function siteFailure(err: unknown, url: string): string {
  const { host, hostname } = new URL(url);
  if (err instanceof SdkHttpError) {
    const name = STATUS_CODES[err.status] ?? "";
    const body = typeof err.data.text === "string" ? err.data.text.trim() : "";
    const tells = body !== name && !body.startsWith("<");
    return `HTTP ${err.status} ${name}\n${tells ? body.slice(0, 300) : ""}`.trim();
  }
  const cause = err instanceof Error ? (err.cause as NodeJS.ErrnoException | undefined) : undefined;
  if (cause?.code === "ECONNREFUSED") return `Nothing answers at ${host}`;
  if (cause?.code === "ENOTFOUND") return `Unknown address: ${hostname}`;
  if (cause?.code?.startsWith("ERR_SSL")) return `No HTTPS at ${host}`;
  return cause?.message || (err instanceof Error ? err.message : String(err));
}
