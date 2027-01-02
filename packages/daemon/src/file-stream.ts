import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { fileType, type FileView } from "@yume/protocol";
import { TAURI_ORIGINS, type DaemonConfig } from "./config.ts";
import { canOpenDocument } from "./file-system.ts";
import { previewType, textPreview, withExternal, withView, type AuthorizeFile, type FileRoots, type ViewReader } from "./files.ts";

interface Grant {
  session: object;
  threadId: string;
  path: string;
  real: string;
  mime: string;
  expires: number;
  external?: { dataDir: string; authorize: AuthorizeFile };
}

type PreviewOrigins = Pick<DaemonConfig, "allowedOrigins" | "publicUrl">;

/** Only emit exact origins. Never copy a request header, wildcard or CSP syntax into the policy. */
function frameAncestors({ allowedOrigins, publicUrl }: PreviewOrigins) {
  const sources = new Set<string>(["'self'", ...TAURI_ORIGINS]);
  const origins = publicUrl ? [...allowedOrigins, new URL(publicUrl).origin] : allowedOrigins;
  for (const origin of origins) {
    const url = URL.parse(origin);
    if (url?.origin === origin && /^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(origin)) sources.add(origin);
  }
  return "frame-ancestors " + [...sources].join(" ");
}

/** A script-free document on the issuing daemon. Its only variable is a server-minted
 * hex token. Relative URLs preserve any reverse proxy prefix and native Range requests. */
function previewPage(ticket: string, mime: string, ancestors: string, req: IncomingMessage, res: ServerResponse) {
  const pdf = mime === "application/pdf";
  if (!pdf && !/^(image|audio|video)\/[a-z0-9.+-]+$/.test(mime)) {
    res.writeHead(415).end();
    return;
  }
  const image = mime.startsWith("image/");
  const tag = mime.startsWith("audio/") ? "audio" : "video";
  const source = pdf ? "object-src" : image ? "img-src" : "media-src";
  const element = pdf ? `<object type="application/pdf" data="../pdf/${ticket}"></object>`
    : image ? `<img src="../${ticket}" alt="">`
    : `<${tag} controls playsinline src="../${ticket}"></${tag}>`;
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; ${source} 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; ${ancestors}`,
  });
  res.end(req.method === "HEAD" ? undefined : `<!doctype html>
<style>
html,body{height:100%;margin:0}body{display:grid;place-items:center}
img,video,object{width:100%;height:100%;object-fit:contain;min-height:0;min-width:0}audio{width:100%}
</style>${element}`);
}

const lifetime = 60 * 60 * 1000;

/** A media element cannot send an Authorization header. Only an authenticated RPC can mint
 * a random, single-file capability. Recheck the thread and open handle on every seek. */
export class FileStreams {
  private revoked = new WeakSet<object>();
  private grants = new Map<string, Grant>();

  private readonly ancestors: string;

  constructor(private roots: (threadId: string) => FileRoots, config: PreviewOrigins) {
    this.ancestors = frameAncestors(config);
  }

  revoke(session: object) {
    this.revoked.add(session);
    for (const [key, grant] of this.grants) if (grant.session === session) this.grants.delete(key);
  }

  view(session: object, threadId: string, path: string, authorize?: AuthorizeFile): Promise<FileView> {
    const roots = this.roots(threadId);
    return withView<FileView>(roots, path, authorize, async (at, handle, size, inline) => {
      const canOpen = canOpenDocument(at.real, Boolean((await handle.stat()).mode & 0o111));
      if (inline) return { path: at.path, size, canOpen, ...inline };
      const type = at.external ? fileType(at.real) : await previewType(handle, size, at.real);
      if (!type) return { ...await textPreview(handle, at.path, size), canOpen };
      if (type.kind === "binary") return { path: at.path, size, canOpen, kind: type.kind };
      const ticket = randomBytes(32).toString("hex");
      for (const [key, grant] of this.grants) if (grant.expires <= Date.now()) this.grants.delete(key);
      if (this.grants.size >= 1024) this.grants.delete(this.grants.keys().next().value!);
      const external = at.external && authorize ? { dataDir: roots.dataDir, authorize } : undefined;
      const grant = { external, session, threadId, path, real: at.real, mime: type.mime, expires: Date.now() + lifetime };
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
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    const frame = resource.startsWith("frame/");
    const pdf = resource.startsWith("pdf/");
    const ticket = frame ? resource.slice(6) : pdf ? resource.slice(4) : resource;
    const grant = this.grants.get(ticket);
    if (!grant || this.revoked.has(grant.session) || grant.expires <= Date.now()) return res.writeHead(401).end();
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405, { Allow: "GET, HEAD" }).end();
    if (frame) return previewPage(ticket, grant.mime, this.ancestors, req, res);
    if (pdf !== (grant.mime === "application/pdf")) return res.writeHead(401).end();
    try {
      const serve: ViewReader<void> = async (at, handle, size, inline) => {
        if (this.revoked.has(grant.session) || this.grants.get(ticket) !== grant || grant.expires <= Date.now()) {
          res.writeHead(401).end();
          return;
        }
        if (inline || at.real !== grant.real) throw new Error("File changed");
        grant.expires = Date.now() + lifetime;
        // A nested PDF checks every ancestor, including the outer desktop app.
        if (pdf) {
          res.setHeader("Content-Security-Policy", `default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; ${this.ancestors}`);
        } else if (grant.mime === "image/svg+xml") {
          res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'");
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
      };
      // A seek must retain the original authorization policy even if the project root changes.
      if (grant.external) await withExternal(grant.external.dataDir, grant.real, grant.external.authorize, serve);
      else await withView(this.roots(grant.threadId), grant.path, undefined, serve);
    } catch {
      if (!res.headersSent) res.writeHead(404).end();
      else res.destroy();
    }
  }
}
