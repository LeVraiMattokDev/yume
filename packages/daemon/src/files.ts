import { isUtf8 } from "node:buffer";
import { type BigIntStats, constants, type Dirent, existsSync } from "node:fs";
import { type FileHandle, lstat, open, opendir, readlink, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileType, type FileEntry, type FileListing, type FilePreview } from "@yume/protocol";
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

export function imageType(path: string): string | undefined {
  const type = fileType(path);
  return type?.kind === "image" ? type.mime : undefined;
}

/** Folders never listed: Git's own data. */
const HIDDEN = new Set([".git"]);

// Not defined on Windows: links there are caught by the identity check after opening.
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;
const O_DIRECTORY = constants.O_DIRECTORY ?? 0;
/** Linux names each open file under /proc: a folder read through it is the one opened, whatever its path became. */
const PROC_FD = process.platform === "linux" && existsSync("/proc/self/fd");
/**
 * Where an open folder can be read by its handle rather than by its path: Linux /proc/self/fd
 * (its entries can be looked up there too), macOS /dev/fd (opening /dev/fd/N copies the handle).
 * Each use is checked: the path must lead to the very folder the handle holds. Tests change the
 * list to try every way on one system.
 */
export const HANDLE_DIRS: string[] = PROC_FD ? ["/proc/self/fd"] : process.platform === "darwin" ? ["/dev/fd"] : [];
/** Whether opendir works through each of HANDLE_DIRS on this system, once tried. */
const usable = new Map<string, boolean>();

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
 * A relative name inside the project ("" for the root, "/" separates folders).
 * A backslash is part of the name on POSIX and a separator on Windows.
 * absolute paths, drive letters, ".." segments and NUL bytes are refused before touching the disk.
 * Then each step is resolved on its own: every one must stay inside the root's real path, and none
 * may come back to a folder already on the way (a link to a parent would nest forever).
 */
export async function locate(root: string, rel: string): Promise<Located> {
  if (rel.includes("\0")) throw outside();
  const clean = sep === "\\" ? rel.replace(/\\/g, "/") : rel;
  if (/^(?:[/\\]|[a-zA-Z]:)/.test(clean) || clean.split(/[/\\]/).includes("..")) throw outside();
  const parts = clean.split("/").filter((p) => p && p !== ".");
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

export function inside(base: string, target: string): boolean {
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
    const at = await locate(root, rel).catch((err) => {
      // Older clients also type Windows folder separators on a connected Unix
      // machine. Only browse that spelling when no exact name was found.
      if (err instanceof RpcError && err.code === "not_found" && sep === "/" && rel.includes("\\")) {
        return locate(root, rel.replace(/\\/g, "/"));
      }
      throw err;
    });
    if (!(await stat(at.real).catch(changed)).isDirectory()) throw new RpcError("bad_request", "Not a folder");
    const before = await steps(at);
    // Folders on the way, by identity too: a bind mount can nest a folder in itself without any link.
    const ids = new Set(before.filter((st) => st.ino !== 0n).map(identity));
    return readFolder(at, before, async (dir, entry) => {
      const { dirents, more } = await names(dir);
      const entries = await Promise.all(dirents.map((d) => describe(at, ids, d.name, entry(d.name))));
      return { path: at.path, entries: entries.sort(compare), truncated: more };
    });
  });
}

/** The folder's names but Git's, at most MAX_ENTRIES of them, and whether there are more. */
async function names(dir: string): Promise<{ dirents: Dirent[]; more: boolean }> {
  const dirents: Dirent[] = [];
  let folder;
  try {
    folder = await opendir(dir);
  } catch (err) {
    throw openError(err);
  }
  // Leaving the loop closes the folder.
  for await (const d of folder) {
    if (HIDDEN.has(d.name)) continue;
    if (dirents.length === MAX_ENTRIES) return { dirents, more: true };
    dirents.push(d);
  }
  return { dirents, more: false };
}

async function describe(at: Located, ids: Set<string>, name: string, full: string): Promise<FileEntry> {
  const path = at.path ? `${at.path}/${name}` : name;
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
      if (imageType(at.real) && size > MAX_IMAGE_BYTES) return { path, size, kind: "large" };
      const type = await previewType(handle, size, at.real);
      if (type?.kind === "image") {
        if (size > MAX_IMAGE_BYTES) return { path, size, kind: "large" };
        const bytes = await readStart(handle, size);
        return { path, size, kind: "image", dataUrl: `data:${type.mime};base64,${bytes.toString("base64")}` };
      }
      if (type?.kind === "binary") return { path, size, kind: "binary" };
      return textPreview(handle, path, size);
    });
  });
}

function expandHome(file: string) {
  return file.startsWith("~/") ? homedir() + file.slice(1) : file;
}

export function externalPath(file: string): string | undefined {
  file = expandHome(file);
  if (sep === "\\") file = file.replace(/^\/(?=[a-z]:\/)/i, "");
  if (!isAbsolute(file) || file.includes("\0") || file.split(/[/\\]/).includes("..") || /^[/\\]{2}/.test(file)) return;
  if (sep === "\\" && !/^[a-z]:[/\\][^:]*$/i.test(file)) return;
  return resolve(file);
}

// A tool image with a non-image name must never grant access to text or a media stream.
export const imageReference = (path: string) => `image:${path}`;

const rasterMimes = new Set(["image/png", "image/apng", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

export function rasterType(bytes: Buffer) {
  const head = bytes.toString("latin1", 0, 16);
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(head)) return "image/gif";
  if (/^RIFF[\s\S]{4}WEBPVP8[ LX]/.test(head)) return "image/webp";
  if (!/^(MZ|\x7fELF|#!)/.test(head) && /^ftypavi[fs]/.test(head.slice(4))) return "image/avif";
}

/** Keep existing project-only formats such as SVG, but never guess a raster MIME from a suffix. */
export function previewImageType(bytes: Buffer, hint?: string) {
  return rasterType(bytes) ?? (hint && !rasterMimes.has(hint) ? hint : undefined);
}

export async function previewType(handle: FileHandle, size: number, path: string) {
  const hint = fileType(path);
  if (hint?.kind === "binary") return hint;
  const mime = previewImageType(await readStart(handle, Math.min(size, 16)), hint?.kind === "image" ? hint.mime : undefined);
  if (mime) return { kind: "image" as const, mime };
  if (hint?.kind === "image") return { kind: "binary" as const, mime: "application/octet-stream" };
  return hint;
}

function matchesSignature(bytes: Buffer, mime: string) {
  // ISO media identifies itself after a box size. Refuse executable headers in that slot.
  if (bytes.toString("latin1", 0, 4).match(/^(MZ|\x7fELF|#!)/)) return false;
  const tag = (start: number, end: number) => bytes.toString("latin1", start, end);
  switch (mime) {
    case "application/pdf": return tag(0, 5) === "%PDF-";
    case "video/mp4":
    case "audio/mp4":
    case "video/quicktime":
    case "video/3gpp":
      return tag(4, 8) === "ftyp" && /^(isom|iso[2-9]|mp4[12]|avc1|M4[AV] |qt  |3g[p2].|dash|MSNV)$/.test(tag(8, 12));
    case "video/webm":
    case "audio/webm":
    case "video/x-matroska": return tag(0, 4) === "\x1aE\xdf\xa3";
    case "audio/ogg":
    case "video/ogg": return tag(0, 4) === "OggS";
    case "video/x-msvideo": return tag(0, 4) === "RIFF" && tag(8, 12) === "AVI ";
    case "video/mpeg": return ["\0\0\x01\xba", "\0\0\x01\xb3"].includes(tag(0, 4));
    case "audio/wav": return tag(0, 4) === "RIFF" && tag(8, 12) === "WAVE";
    case "audio/flac": return tag(0, 4) === "fLaC";
    case "audio/aiff": return tag(0, 4) === "FORM" && ["AIFF", "AIFC"].includes(tag(8, 12));
    case "audio/mpeg": return tag(0, 3) === "ID3" || /^\xff[\xfb\xfa\xf3\xf2\xe3\xe2]/.test(tag(0, 2));
    case "audio/aac": return /^\xff[\xf0\xf1\xf8\xf9]/.test(tag(0, 2));
    default: return false;
  }
}

export type AuthorizeFile = (path: string) => boolean;
type Inline = { kind: "image"; dataUrl: string } | { kind: "text"; content: string; truncated: false };
export type ViewReader<T> = (at: { path: string; real: string; external?: boolean }, handle: FileHandle, size: number, inline?: Inline) => Promise<T>;

/** Match canonical components, including password stores outside their default locations. */
async function protectedFile(path: string, dataDir: string) {
  const parts = path.toLowerCase().split(sep);
  const name = parts.at(-1)!;
  if ([".netrc", ".git-credentials", ".npmrc", ".pypirc"].includes(name)) return true;
  const parent = parts.at(-2);
  if ((parent === ".docker" && name === "config.json") || (parent === ".kube" && name === "config")) return true;
  // Allow suffixes on SSH key names, including certificates, public keys and backups.
  if (/^id_(?:rsa|ed25519(?:_sk)?|ecdsa(?:_sk)?|dsa)(?:$|[._~-])/.test(name)) return true;
  if (/^\.env|\.(?:pem|key|kdb|kdbx|keyx|keyring|keychain(?:-db)?|1pux|1pif|agilekeychain|opvault|bwdb)$/.test(name)) return true;
  if (parts.some((part) => [".ssh", ".gnupg", ".aws", ".yume", ".password-store", "keyrings", "keychains"].includes(part)
    || /(?:keepass|1password|bitwarden|\.opvault$|\.agilekeychain$)/.test(part))) return true;
  if (parts.some((part, i) => part === ".config" && parts[i + 1] === "gh")) return true;
  const data = await realpath(dataDir).catch(() => null);
  return !data || inside(data, path);
}

/** Authorize before probing the file. Check the same handle used for inline bytes or a range. */
export function withExternal<T>(dataDir: string, path: string, authorize: AuthorizeFile, use: ViewReader<T>) {
  return retry(async () => {
    const imageOnly = !authorize(path);
    if (imageOnly && !authorize(imageReference(path))) throw outside();
    const type = fileType(path);
    if (type?.kind === "binary") throw outside();
    const entry = await lstat(path).catch(() => null);
    const real = await realpath(path).catch(() => null);
    if (!entry?.isFile() || real !== path || await protectedFile(real, dataDir)) throw outside();
    return withFile(path, path, async (handle, size) => {
      const at = { path, real: path, external: true };
      const head = await readStart(handle, Math.min(size, 16));
      if (rasterType(head)) {
        if (size > MAX_IMAGE_BYTES) throw outside();
        const bytes = await readStart(handle, size);
        const mime = rasterType(bytes);
        if (!mime || bytes.length !== size) throw outside();
        return use(at, handle, size, { kind: "image", dataUrl: `data:${mime};base64,${bytes.toString("base64")}` });
      }
      if (imageOnly || type?.kind === "image") throw outside();
      if (type) {
        if (!matchesSignature(head, type.mime)) throw outside();
        return use(at, handle, size);
      }
      if (size > MAX_TEXT_BYTES) throw outside();
      const bytes = await readStart(handle, size);
      if (bytes.length !== size || bytes.includes(0) || isBinary(bytes) || !isUtf8(bytes)) throw outside();
      return use(at, handle, size, { kind: "text", content: bytes.toString("utf8"), truncated: false });
    });
  });
}

export async function textPreview(handle: FileHandle, path: string, size: number) {
  const bytes = await readStart(handle, Math.min(size, MAX_TEXT_BYTES));
  if (isBinary(bytes)) return { path, size, kind: "binary" as const };
  // A cut in the middle of a UTF-8 character is dropped, not shown as a broken glyph.
  const content = new TextDecoder("utf-8", { fatal: false }).decode(size > MAX_TEXT_BYTES ? trimPartialChar(bytes) : bytes);
  return { path, size, kind: "text" as const, content, truncated: size > MAX_TEXT_BYTES };
}

export interface FileRoots {
  dataDir: string;
  cwd: string;
  attachments: string;
}

/** Only absolute paths outside both viewer roots can request thread authorization. */
class OutsideView extends RpcError {
  constructor(readonly path: string) {
    super("bad_request", "Path outside the project");
  }
}

/** Raw paths from the explorer stay literal. File URLs are decoded once, before checking segments. */
export async function locateView({ cwd, attachments }: FileRoots, path: string): Promise<Located> {
  path = expandHome(path);
  if (/^file:/i.test(path)) {
    if (!/^file:\/\/(localhost)?\//i.test(path)) throw outside();
    try {
      path = decodeURIComponent(path.replace(/^file:\/\/(localhost)?/i, "").split(/[?#]/)[0]!);
    } catch {
      throw outside();
    }
  }
  if (sep === "\\") path = path.replace(/^\/(?=[a-z]:\/)/i, "");
  if (path.split(/[/\\]/).includes("..") || /^[/\\]{2}/.test(path)) throw outside();
  if (!isAbsolute(path)) return locate(cwd, path);
  for (const root of [cwd, attachments]) {
    // A replaced attachments directory must not redefine this thread's allowed root.
    if (root === attachments && !(await lstat(root).catch(() => null))?.isDirectory()) continue;
    if (inside(root, path)) return locate(root, relative(root, path));
    const base = await realpath(root).catch(() => null);
    if (base && inside(base, path)) return locate(base, relative(base, path));
  }
  throw new OutsideView(path);
}

export function withView<T>(roots: FileRoots, path: string, authorize: AuthorizeFile | undefined, use: ViewReader<T>) {
  return retry(async () => {
    let at: Located;
    try {
      at = await locateView(roots, path);
    } catch (err) {
      if (!(err instanceof OutsideView) || !authorize) throw err;
      const normalized = externalPath(err.path);
      if (!normalized) throw outside();
      return withExternal(roots.dataDir, normalized, authorize, use);
    }
    if (!(await stat(at.real).catch(changed)).isFile()) throw notRegular();
    return withFile(at.base, at.real, (handle, size) => use(at, handle, size));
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
 * Reads the folder `at.real` so that a link swapped into its path never makes another folder
 * the one read. The folder is opened (without following a last link) and checked first, then:
 * - Linux: names and entries are read through the handle (/proc/self/fd/N);
 * - macOS: names through /dev/fd/N, a copy of the handle; kinds and sizes by path, then every
 *   step of the path is checked again;
 * - elsewhere (Windows): by path, with every step checked (a folder, not a link, same device and
 *   inode) before and after reading. That catches a swap still in place when the read ends, not
 *   one undone during it: Node offers no way there to read a folder from a handle.
 */
async function readFolder<T>(at: Located, before: BigIntStats[], read: (dir: string, entry: (name: string) => string) => Promise<T>): Promise<T> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(at.real, constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  } catch (err) {
    // Windows may not open a folder at all: it is then read by path only.
    if (process.platform !== "win32") throw openError(err);
  }
  try {
    if (handle && !(await opened(handle, at.base, at.real)).isDirectory()) throw new Changed();
    const via = handle ? await byHandle(handle, at.real) : null;
    if (via?.entries) return await read(via.dir, (name) => `${via.dir}/${name}`);
    const result = await read(via?.dir ?? at.real, (name) => resolve(at.real, name));
    await steady(at, before);
    if (handle) await opened(handle, at.base, at.real);
    return result;
  } finally {
    await handle?.close();
  }
}

/** A path that names the open folder itself (checked to be it), or null when the system has none. */
async function byHandle(handle: FileHandle, real: string): Promise<{ dir: string; entries: boolean } | null> {
  const held = await handle.stat({ bigint: true });
  for (const prefix of HANDLE_DIRS) {
    if (!(await works(prefix, real))) continue;
    const dir = `${prefix}/${handle.fd}`;
    try {
      const st = await stat(dir, { bigint: true });
      if (st.dev === held.dev && st.ino === held.ino) return { dir, entries: prefix === "/proc/self/fd" };
    } catch {
      /* not offered here */
    }
  }
  return null;
}

/** Whether a folder opens through `prefix`, tried once on a handle of its own (opening it again shares the read position). */
async function works(prefix: string, real: string): Promise<boolean> {
  const known = usable.get(prefix);
  if (known !== undefined) return known;
  let ok = false;
  const probe = await open(real, constants.O_RDONLY | O_DIRECTORY).catch(() => null);
  if (probe) {
    try {
      await (await opendir(`${prefix}/${probe.fd}`)).close();
      ok = true;
    } catch {
      ok = false;
    } finally {
      await probe.close();
    }
    usable.set(prefix, ok);
  }
  return ok;
}

/** Every step of the path, root included, as it is now: each one a folder, none a link. */
async function steps(at: Located): Promise<BigIntStats[]> {
  return Promise.all(
    at.chain.map(async (dir) => {
      const st = await lstat(dir, { bigint: true }).catch(changed);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Changed();
      return st;
    }),
  );
}

/** No step of the path changed since `before`, and the folder still resolves to itself. */
async function steady(at: Located, before: BigIntStats[]): Promise<void> {
  const now = await steps(at);
  if (now.some((st, i) => identity(st) !== identity(before[i]!))) throw new Changed();
  if ((await realpath(at.real).catch(changed)) !== at.real) throw new Changed();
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
