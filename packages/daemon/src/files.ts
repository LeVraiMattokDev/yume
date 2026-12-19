import { open, readdir, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import type { FileEntry, FileListing, FilePreview } from "@yume/protocol";
import { RpcError } from "./errors.ts";

/** Text shown at most (the start of longer files). */
export const MAX_TEXT_BYTES = 512 * 1024;
/** Images shown up to this size. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Entries listed per folder. */
export const MAX_ENTRIES = 2000;
/** Bytes looked at to tell text from binary. */
const SNIFF_BYTES = 8000;

const IMAGES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

/** Folders never listed: Git's own data. */
const HIDDEN = new Set([".git"]);

const outside = () => new RpcError("bad_request", "Path outside the project");

/**
 * Real path of `rel` inside `root`. `rel` is relative ("" for the root, "/" or "\" as separators);
 * absolute paths, drive letters, ".." segments and NUL bytes are refused before touching the disk,
 * then links are resolved and the result must still be inside the root's real path.
 */
export async function confine(root: string, rel: string): Promise<string> {
  if (rel.includes("\0")) throw outside();
  const clean = rel.replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean) || clean.split("/").includes("..")) throw outside();
  let base: string;
  try {
    base = await realpath(root);
  } catch {
    throw new RpcError("not_found", "Folder not found");
  }
  let target: string;
  try {
    target = await realpath(resolve(base, clean || "."));
  } catch {
    throw new RpcError("not_found", "File not found");
  }
  if (!inside(base, target)) throw outside();
  return target;
}

function inside(base: string, target: string): boolean {
  const r = relative(base, target);
  return r === "" || (!isAbsolute(r) && r !== ".." && !r.startsWith(`..${sep}`));
}

/** Folders first, then files, natural order ("file2" before "file10"). */
function compare(a: FileEntry, b: FileEntry): number {
  const rank = (e: FileEntry) => (e.kind === "dir" ? 0 : 1);
  return rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

export async function listFolder(root: string, rel: string): Promise<FileListing> {
  const dir = await confine(root, rel);
  const base = await realpath(root);
  if (!(await stat(dir)).isDirectory()) throw new RpcError("bad_request", "Not a folder");
  const prefix = relative(base, dir).split(sep).filter(Boolean).join("/");
  const all = (await readdir(dir, { withFileTypes: true })).filter((d) => !HIDDEN.has(d.name));
  const picked = all.slice(0, MAX_ENTRIES);
  const entries = await Promise.all(
    picked.map(async (d): Promise<FileEntry> => {
      const path = prefix ? `${prefix}/${d.name}` : d.name;
      const full = resolve(dir, d.name);
      try {
        // Links are followed only when they stay inside the folder.
        const real = d.isSymbolicLink() ? await realpath(full) : full;
        if (!inside(base, real)) return { name: d.name, path, kind: "outside" };
        const st = await stat(real);
        return st.isDirectory() ? { name: d.name, path, kind: "dir" } : { name: d.name, path, kind: "file", size: st.size };
      } catch {
        // Broken link or vanished file: listed, opening it says it is gone.
        return { name: d.name, path, kind: "file" };
      }
    }),
  );
  return { path: prefix, entries: entries.sort(compare), truncated: all.length > picked.length };
}

export async function readPreview(root: string, rel: string): Promise<FilePreview> {
  const file = await confine(root, rel);
  const base = await realpath(root);
  const st = await stat(file);
  if (st.isDirectory()) throw new RpcError("bad_request", "Not a file");
  const path = relative(base, file).split(sep).join("/");
  const size = st.size;
  const image = IMAGES[extname(file).slice(1).toLowerCase()];
  if (image) {
    if (size > MAX_IMAGE_BYTES) return { path, size, kind: "large" };
    const bytes = await readStart(file, size);
    return { path, size, kind: "image", dataUrl: `data:${image};base64,${bytes.toString("base64")}` };
  }
  const bytes = await readStart(file, Math.min(size, MAX_TEXT_BYTES));
  if (isBinary(bytes)) return { path, size, kind: "binary" };
  // A cut in the middle of a UTF-8 character is dropped, not shown as a broken glyph.
  const content = new TextDecoder("utf-8", { fatal: false }).decode(size > MAX_TEXT_BYTES ? trimPartialChar(bytes) : bytes);
  return { path, size, kind: "text", content, truncated: size > MAX_TEXT_BYTES };
}

async function readStart(file: string, length: number): Promise<Buffer> {
  const fd = await open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await fd.read(buffer, read, length - read, read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return buffer.subarray(0, read);
  } finally {
    await fd.close();
  }
}

/** A NUL byte, or many control characters, in the first bytes: not text. */
export function isBinary(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, SNIFF_BYTES);
  if (!head.length) return false;
  let control = 0;
  for (const b of head) {
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32 && b !== 27)) control++;
  }
  return control / head.length > 0.1;
}

function trimPartialChar(bytes: Buffer): Buffer {
  let end = bytes.length;
  // Step back over continuation bytes (10xxxxxx) to the lead byte, and drop it if its sequence is cut.
  let i = end - 1;
  while (i >= 0 && i > end - 4 && (bytes[i]! & 0xc0) === 0x80) i--;
  if (i >= 0) {
    const lead = bytes[i]!;
    const need = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (end - i < need) end = i;
  }
  return bytes.subarray(0, end);
}
