import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { fileType, type FileView } from "@yume/protocol";
import { canOpenDocument } from "./file-system.ts";
import { textPreview, withView, type FileRoots } from "./files.ts";

interface Grant {
  session: object;
  threadId: string;
  path: string;
  real: string;
  mime: string;
  expires: number;
}

const lifetime = 60 * 60 * 1000;

/** A media element cannot send an Authorization header. Only an authenticated RPC can mint
 * a random, single-file capability. Recheck the thread and open handle on every seek. */
export class FileStreams {
  private revoked = new WeakSet<object>();
  private grants = new Map<string, Grant>();

  constructor(private roots: (threadId: string) => FileRoots) {}

  revoke(session: object) {
    this.revoked.add(session);
    for (const [key, grant] of this.grants) if (grant.session === session) this.grants.delete(key);
  }

  view(session: object, threadId: string, path: string): Promise<FileView> {
    return withView<FileView>(this.roots(threadId), path, async (at, handle, size) => {
      const type = fileType(at.real);
      const canOpen = canOpenDocument(at.real, Boolean((await handle.stat()).mode & 0o111));
      if (!type) return { ...await textPreview(handle, at.path, size), canOpen };
      if (type.kind === "binary") return { path: at.path, size, canOpen, kind: type.kind };
      const ticket = randomBytes(32).toString("hex");
      for (const [key, grant] of this.grants) if (grant.expires <= Date.now()) this.grants.delete(key);
      if (this.grants.size >= 1024) this.grants.delete(this.grants.keys().next().value!);
      const grant = { session, threadId, path, real: at.real, mime: type.mime, expires: Date.now() + lifetime };
      // No async boundary between the final session check and publication.
      if (this.revoked.has(session)) throw new Error("Session closed");
      this.grants.set(ticket, grant);
      return { path: at.path, size, canOpen, kind: type.kind, ticket };
    });
  }

  async serve(resource: string, req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; base-uri 'none'");
    const pdf = resource.startsWith("pdf/");
    const ticket = pdf ? resource.slice(4) : resource;
    const grant = this.grants.get(ticket);
    if (!grant || this.revoked.has(grant.session) || pdf !== (grant.mime === "application/pdf") || grant.expires <= Date.now()) return res.writeHead(401).end();
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405, { Allow: "GET, HEAD" }).end();
    try {
      await withView(this.roots(grant.threadId), grant.path, async (at, handle, size) => {
        if (this.revoked.has(grant.session) || this.grants.get(ticket) !== grant || grant.expires <= Date.now()) {
          res.writeHead(401).end();
          return;
        }
        if (at.real !== grant.real) throw new Error("File changed");
        grant.expires = Date.now() + lifetime;
        if (grant.mime === "image/svg+xml") {
          res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        }
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Type", grant.mime);
        const range = req.headers.range;
        let start = 0;
        let end = size - 1;
        if (range !== undefined) {
          const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
          if (match && (match[1] || match[2])) {
            start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
            if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
          } else start = size;
          if (start > end) {
            res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
            return;
          }
          res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
        }
        res.writeHead(range !== undefined ? 206 : 200, { "Content-Length": end - start + 1 });
        if (!size || req.method === "HEAD") res.end();
        else await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
      });
    } catch {
      if (!res.headersSent) res.writeHead(404).end();
      else res.destroy();
    }
  }
}
