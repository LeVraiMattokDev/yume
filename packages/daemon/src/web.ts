import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream";
import { createGzip } from "node:zlib";

/** What the built app is made of: nothing else is served. */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** Sent compressed: pictures and fonts already are. */
const TEXT = new Set([".html", ".js", ".css", ".webmanifest", ".svg"]);

/** The page holds the token: it runs its own scripts only, and nobody frames it. */
const POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss:",
  "frame-src 'self' http: https:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The file of `root` behind an address, or null. Nothing outside of `root` is ever one. */
function fileOf(root: string, path: string): string | null {
  try {
    const file = join(root, decodeURIComponent(path === "/" ? "/index.html" : path));
    return file.startsWith(join(root, sep)) && statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** Serves one file of the built app; false when there is none at this address. */
export function serveWeb(root: string, path: string, req: IncomingMessage, res: ServerResponse): boolean {
  const file = fileOf(root, path);
  const type = file && TYPES[extname(file)];
  if (!file || !type) return false;
  const zipped = TEXT.has(extname(file)) && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
  res.writeHead(200, {
    "content-type": type,
    ...(zipped ? { "content-encoding": "gzip" } : {}),
    vary: "accept-encoding",
    // Vite names them by their content.
    "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "content-security-policy": POLICY,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  pipeline([createReadStream(file), ...(zipped ? [createGzip()] : []), res], () => {});
  return true;
}
