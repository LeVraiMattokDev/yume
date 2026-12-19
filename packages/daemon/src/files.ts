import { type BigIntStats, constants, type Dirent, existsSync } from "node:fs";
import { type FileHandle, lstat, open, readdir, readlink, realpath, stat } from "node:fs/promises";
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
/** Tries when a file changes between resolving its path and opening it. */
const ATTEMPTS = 3;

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

// Not defined on Windows: links there are caught by the identity check after opening.
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const O_DIRECTORY = constants.O_DIRECTORY ?? 0;
/** Linux names each open file under /proc: a folder read through it is the one opened, whatever its path became. */
const PROC_FD = process.platform === "linux" && existsSync("/proc/self/fd");

const outside = () => new RpcError("bad_request", "Path outside the project");
const notRegular = () => new RpcError("bad_request", "Not a regular file");
const loop = () => new RpcError("bad_request", "Folder loop");

/** The path changed between resolving and opening it (a link swapped in, a file replaced). */
class Changed extends Error {}
const changed = (): never => {
  throw new Changed();
};

/** A path of the project: the one the client asked for, and where it really is. */
export interface Located {
  /** Real path of the project folder. */
  base: string;
  /** Logical path, as the client navigates: "src/lib", "" for the root. Links keep their own name. */
  path: string;
  /** Real path of the target. */
  real: string;
  /** Real paths of the root, then of each folder down to the target: a link back to one of them is a loop. */
  chain: string[];
}

/**
 * Where `rel` really is inside `root`. `rel` is relative ("" for the root, "/" or "\" as separators);
 * absolute paths, drive letters, ".." segments and NUL bytes are refused before touching the disk.
 * Then each step is resolved on its own: every one must stay inside the root's real path, and none
 * may come back to a folder already on the way (a link to a parent would nest forever).
 */
export async function locate(root: string, rel: string): Promise<Located> {
  if (rel.includes("\0")) throw outside();
  const clean = rel.replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) throw outside();
  const parts = clean.split("/").filter((p) => p && p !== ".");
  if (parts.includes("..")) throw outside();
  let base: string;
  try {
    base = await realpath(root);
  } catch {
    throw new RpcError("not_found", "Folder not found");
  }
  const chain = [base];
  for (let i = 1; i <= parts.length; i++) {
    let real: string;
    try {
      real = await realpath(resolve(base, ...parts.slice(0, i)));
    } catch {
      throw new RpcError("not_found", "File not found");
    }
    if (!inside(base, real)) throw outside();
    if (chain.includes(real)) throw loop();
    chain.push(real);
  }
  return { base, path: parts.join("/"), real: chain.at(-1)!, chain };
}

function inside(base: string, target: string): boolean {
  const r = relative(base, target);
  return r === "" || (!isAbsolute(r) && r !== ".." && !r.startsWith(`..${sep}`));
}

/** Folders first, then files, natural order ("file2" before "file10"). */
function compare(a: FileEntry, b: FileEntry): number {
  const rank = (e: FileEntry) => (e.kind === "dir" || e.kind === "loop" ? 0 : 1);
  return rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

const identity = (st: BigIntStats) => `${st.dev}:${st.ino}`;

export async function listFolder(root: string, rel: string): Promise<FileListing> {
  return retry(async () => {
    const at = await locate(root, rel);
    if (!(await stat(at.real).catch(changed)).isDirectory()) throw new RpcError("bad_request", "Not a folder");
    // Folders on the way, by identity too: a bind mount can nest a folder in itself without any link.
    const ids = new Set<string>();
    for (const dir of at.chain) {
      const st = await stat(dir, { bigint: true });
      if (st.ino) ids.add(identity(st));
    }
    return withFolder(at.base, at.real, async (dir) => {
      const all = (await readdir(dir, { withFileTypes: true })).filter((d) => !HIDDEN.has(d.name));
      const picked = all.slice(0, MAX_ENTRIES);
      const entries = await Promise.all(picked.map((d) => describe(at, ids, dir, d)));
      return { path: at.path, entries: entries.sort(compare), truncated: all.length > picked.length };
    });
  });
}

async function describe(at: Located, ids: Set<string>, dir: string, d: Dirent): Promise<FileEntry> {
  const name = d.name;
  const path = at.path ? `${at.path}/${name}` : name;
  const full = resolve(dir, name);
  try {
    let real = resolve(at.real, name);
    let st = await lstat(full, { bigint: true });
    if (st.isSymbolicLink()) {
      // Links are followed only when they stay inside the folder.
      real = await realpath(full);
      if (!inside(at.base, real)) return { name, path, kind: "outside" };
      st = await stat(real, { bigint: true });
    }
    if (st.isDirectory()) {
      const back = at.chain.includes(real) || (st.ino !== 0n && ids.has(identity(st)));
      return { name, path, kind: back ? "loop" : "dir" };
    }
    if (st.isFile()) return { name, path, kind: "file", size: Number(st.size) };
    // A pipe, a socket or a device: listed, never opened.
    return { name, path, kind: "special" };
  } catch {
    // Broken link or vanished file: listed, opening it says it is gone.
    return { name, path, kind: "file" };
  }
}

export async function readPreview(root: string, rel: string): Promise<FilePreview> {
  return retry(async () => {
    const at = await locate(root, rel);
    const st = await stat(at.real).catch(changed);
    if (st.isDirectory()) throw new RpcError("bad_request", "Not a file");
    // Opening a pipe waits for a writer, a device can read forever: only regular files are opened.
    if (!st.isFile()) throw notRegular();
    return withFile(at.base, at.real, async (handle, size) => {
      const path = at.path;
      const image = IMAGES[extname(at.real).slice(1).toLowerCase()];
      if (image) {
        if (size > MAX_IMAGE_BYTES) return { path, size, kind: "large" };
        const bytes = await readStart(handle, size);
        return { path, size, kind: "image", dataUrl: `data:${image};base64,${bytes.toString("base64")}` };
      }
      const bytes = await readStart(handle, Math.min(size, MAX_TEXT_BYTES));
      if (isBinary(bytes)) return { path, size, kind: "binary" };
      // A cut in the middle of a UTF-8 character is dropped, not shown as a broken glyph.
      const content = new TextDecoder("utf-8", { fatal: false }).decode(size > MAX_TEXT_BYTES ? trimPartialChar(bytes) : bytes);
      return { path, size, kind: "text", content, truncated: size > MAX_TEXT_BYTES };
    });
  });
}

/** Runs again when the path changed under it (an editor replacing the file); a lasting change is refused. */
async function retry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof Changed)) throw err;
      if (attempt >= ATTEMPTS) throw new RpcError("conflict", "The file changed while opening it, try again");
    }
  }
}

/**
 * Opens `real` without following a link in its last step and without waiting on a pipe, then
 * checks that the handle is a regular file and is still what `real` names inside the root.
 */
async function withFile<T>(base: string, real: string, use: (handle: FileHandle, size: number) => Promise<T>): Promise<T> {
  let handle: FileHandle;
  try {
    handle = await open(real, constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (err) {
    throw openError(err);
  }
  try {
    const st = await opened(handle, base, real);
    if (!st.isFile()) throw notRegular();
    return await use(handle, Number(st.size));
  } finally {
    await handle.close();
  }
}

/**
 * Reads the folder `real`. On Linux through its open handle (/proc/self/fd), so a folder swapped
 * for a link after the check is never the one read. Elsewhere the folder's identity is compared
 * before and after reading.
 */
async function withFolder<T>(base: string, real: string, read: (dir: string) => Promise<T>): Promise<T> {
  if (PROC_FD) {
    let handle: FileHandle;
    try {
      handle = await open(real, constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    } catch (err) {
      throw openError(err);
    }
    try {
      if (!(await opened(handle, base, real)).isDirectory()) throw new Changed();
      return await read(`/proc/self/fd/${handle.fd}`);
    } finally {
      await handle.close();
    }
  }
  const before = await stat(real, { bigint: true });
  const result = await read(real);
  await same(base, real, before);
  return result;
}

/** The handle's file, checked against the path it was opened from. */
async function opened(handle: FileHandle, base: string, real: string): Promise<BigIntStats> {
  const st = await handle.stat({ bigint: true });
  if (PROC_FD && (await readlink(`/proc/self/fd/${handle.fd}`).catch(() => null)) !== real) throw new Changed();
  await same(base, real, st);
  return st;
}

/** `real` still resolves to itself, inside the root, and to the same file as `st`. */
async function same(base: string, real: string, st: BigIntStats): Promise<void> {
  let now: string;
  let nowSt: BigIntStats;
  try {
    now = await realpath(real);
    nowSt = await stat(now, { bigint: true });
  } catch {
    throw new Changed();
  }
  if (now !== real || !inside(base, now) || nowSt.dev !== st.dev || nowSt.ino !== st.ino) throw new Changed();
}

function openError(err: unknown): Error {
  const code = (err as NodeJS.ErrnoException).code;
  // ELOOP or ENOTDIR: the last step became a link; ENOENT: it went away.
  if (code === "ELOOP" || code === "ENOTDIR" || code === "EMLINK") return new Changed();
  if (code === "ENOENT") return new RpcError("not_found", "File not found");
  if (code === "ENXIO") return notRegular();
  return err instanceof Error ? err : new Error(String(err));
}

async function readStart(handle: FileHandle, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, read);
    if (!bytesRead) break;
    read += bytesRead;
  }
  return buffer.subarray(0, read);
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
