import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolImage } from "@yume/protocol";
import { attachmentPath } from "./attachments.ts";
import { externalPath, inside, rasterType, MAX_IMAGE_BYTES } from "./files.ts";
import { MAX_ENCODED, MAX_IMAGES } from "./providers/images.ts";

const unavailable: ToolImage = { kind: "unavailable" };

/** Keep only references in messages. Local bytes are read on demand. */
export function storeToolImages(sources: string[], cwd: string, dataDir: string, threadId: string): ToolImage[] {
  const attachments = join(dataDir, "attachments", threadId);
  let remaining = MAX_IMAGE_BYTES;
  return sources.slice(0, MAX_IMAGES).map((source): ToolImage => {
    try {
      if (/^data:/i.test(source)) {
        const prefix = /^data:image\/(png|jpeg|gif|webp|avif);base64,/i.exec(source);
        if (!prefix || source.length > MAX_ENCODED + prefix[0].length) return unavailable;
        const encoded = source.slice(prefix[0].length);
        if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return unavailable;
        const bytes = Buffer.from(encoded, "base64");
        const mime = rasterType(bytes);
        if (!mime || bytes.length > remaining) return unavailable;
        remaining -= bytes.length;
        const path = attachmentPath(dataDir, threadId, `image.${mime.slice("image/".length)}`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes, { flag: "wx" });
        return { kind: "attachment", path: relative(attachments, path).split(sep).join("/") };
      }
      if (/^https?:\/\//i.test(source)) {
        const url = new URL(source);
        if (url.username || url.password || source.length > 4096) return unavailable;
        return { kind: "remote", url: url.href };
      }
      if (!source || source.length > 4096 || source.includes("\0") || source.split(/[\\/]/).includes("..")) return unavailable;
      const file = /^file:/i.test(source) ? fileURLToPath(source) : source;
      if (!isAbsolute(file) && /^[a-z][a-z0-9+.-]*:/i.test(file)) return unavailable;
      for (const [kind, root] of [["attachment", attachments], ["project", cwd]] as const) {
        if (!root || (kind === "attachment" && !isAbsolute(file))) continue;
        const path = isAbsolute(file) ? relative(root, file) : file;
        if (path && !isAbsolute(path) && !/^(?:[a-z]:|[/\\]|\.\.(?:[/\\]|$))/i.test(path)) return { kind, path: path.split(sep).join("/") };
      }
      const path = externalPath(file);
      if (path && !inside(dirname(attachments), path)) return { kind: "external", path };
    } catch {
      // Invalid URIs and storage failures must not interrupt the agent's reply.
    }
    return unavailable;
  });
}
