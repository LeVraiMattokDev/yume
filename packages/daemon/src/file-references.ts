import { fileLink, type MessagePart } from "@yume/protocol";
import { externalPath } from "./files.ts";
import { toolFile } from "./providers/tools.ts";

const localStart = /^(?:\/|~\/|file:\/\/|[a-z]:[/\\])/i;

/** Only link destinations have URL escapes and fragments. A literal tool path can contain % or #. */
function matches(value: string, path: string, link = false) {
  if (!localStart.test(value) || value.endsWith("/")) return false;
  const name = link || /^file:/i.test(value) ? fileLink(value)?.path : value;
  return !!name && externalPath(name) === path;
}

/** Consume whole tokens, including non-local ones. Never search inside a URL or a longer path. */
function mentions(text: string, path: string) {
  if (/\s/.test(path) && matches(text, path)) return true;
  const tokens = /[*_]{0,3}!?\[[^\]\n]*\]\((?:<([^>\n]+)>|(\S+?))(?:[ \t]+"[^"\n]*")?\)[*_]{0,3}(?=$|[\s.,;!?])|(["'`])([^\n]*?)\3(?=$|[\s.,;!?}\]])|\S+/g;
  for (const match of text.matchAll(tokens)) {
    const destination = match[1] ?? match[2];
    if (destination) {
      if (matches(destination, path, true)) return true;
    } else {
      const token = match[4] ?? match[0].replace(/[.,;!]$/, "").replace(/^\((.*)\)$/, "$1");
      if (matches(token, path)) return true;
    }
  }
  return false;
}

/** Some tools return serialized results. Inspect string values, never keys or URL substrings. */
function resultMentions(output: string, path: string) {
  if (/^\s*[\[{]/.test(output)) {
    try {
      const pending: unknown[] = [JSON.parse(output)];
      while (pending.length) {
        const value = pending.pop();
        if (typeof value === "string") {
          // A structured path with spaces is one value. A prefix is never a second reference.
          if (localStart.test(value) ? matches(value, path) : mentions(value, path)) return true;
        }
        if (value && typeof value === "object") for (const child of Object.values(value)) pending.push(child);
      }
      return false;
    } catch {
      // Ordinary output can also start with a bracket.
    }
  }
  return mentions(output, path);
}

export function referencesFile(part: MessagePart, path: string): boolean {
  if (part.kind === "text" || part.kind === "reasoning") return mentions(part.text, path);
  if (part.kind === "attachment") return matches(part.path, path);
  if (part.kind !== "tool" || part.status !== "done") return false;
  if (part.images?.some((image) => image.kind === "external" && image.path === path)) return true;
  if (part.output && resultMentions(part.output, path)) return true;
  if (part.category !== "edit" || !part.input || typeof part.input !== "object") return false;
  const target = toolFile(part.input as Record<string, unknown>);
  return !!target && matches(target, path);
}
