import { fileLink, type Message } from "@yume/protocol";
import { externalPath, imageReference, imageType } from "./files.ts";
import { toolFile } from "./providers/tools.ts";

const localStart = /^(?:\/|~\/|file:\/\/|[a-z]:[/\\])/i;

/** Only explicit file arguments are trusted. Never search tool output, commands or file contents. */
const fileTools = new Set([
  "read", "read_file", "readfile", "read_many_files", "view_file", "image_view", "view_image", "read_image", "viewimage", "readimage",
  "write", "write_file", "writefile", "write_to_file", "create_file", "edit", "edit_file", "editfile", "multiedit", "notebookedit",
  "replace", "replace_file_content", "multi_replace_file_content", "str_replace", "search_replace",
]);

export function collectFileReferences(message: Pick<Message, "role" | "parts">, paths: Set<string>) {
  function add(value: string, link = false) {
    if (!localStart.test(value) || value.endsWith("/")) return;
    const name = link || /^file:/i.test(value) ? fileLink(value)?.path : value;
    const path = name && externalPath(name);
    if (path) paths.add(path);
  }

  for (const part of message.parts) {
    if (message.role === "user" && part.kind === "attachment") add(part.path);
    if (message.role !== "assistant") continue;
    if (part.kind === "text") {
      mentions(part.text, add);
    } else if (part.kind === "tool" && part.status === "done") {
      for (const image of part.images ?? []) if (image.kind === "external") {
        const path = externalPath(image.path);
        if (path) paths.add(imageType(path) ? path : imageReference(path));
      }
      if (!fileTools.has(part.name.toLowerCase().replace(/toolcall$/, "")) || !part.input || typeof part.input !== "object") continue;
      if (part.category && part.category !== "read" && part.category !== "edit") continue;
      const input = part.input as Record<string, unknown>;
      const target = toolFile(input);
      if (target) add(target);
      if (Array.isArray(input.paths)) for (const path of input.paths) if (typeof path === "string") add(path);
    }
  }
}

/** Consume whole tokens, including non-local ones. Never search inside a URL or a longer path. */
function mentions(text: string, add: (value: string, link?: boolean) => void) {
  if (localStart.test(text) && /[ \t]/.test(text) && !/[\r\n]/.test(text)) add(text);
  const tokens = /[*_]{0,3}!?\[[^\]\n]*\]\((?:<([^>\n]+)>|(\S+?))(?:[ \t]+"[^"\n]*")?\)[*_]{0,3}(?=$|[\s.,;!?])|(["'`])([^\n]*?)\3(?=$|[\s.,;!?}\]])|\S+/g;
  for (const match of text.matchAll(tokens)) {
    const destination = match[1] ?? match[2];
    if (destination) add(destination, true);
    else add(match[4] ?? match[0].replace(/[.,;!]$/, "").replace(/^\((.*)\)$/, "$1"));
  }
}
