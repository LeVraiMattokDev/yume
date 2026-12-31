import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fuzzyMatcher, type FileEntry } from "@yume/protocol";
import { locate } from "./files.ts";
import { git, isGitRepo } from "./git.ts";

const MAX_FOUND = 40;
/** What is read of a very large repository, and of a folder without git: a home folder can hold millions of files. */
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_NAMES = 20_000;
/** Without git to say what to leave out: folders nobody looks for a file in. */
const SKIPPED = new Set(["node_modules", "AppData", "Library"]);
const KEEP_MS = 10_000;

/** The last folder searched: a name comes letter by letter, the files are listed once. */
let last: { root: string; at: number; entries: Promise<FileEntry[]>; timer?: NodeJS.Timeout } | undefined;

function clearLast(entry?: typeof last) {
  if (!last || (entry && last !== entry)) return;
  clearTimeout(last.timer);
  last = undefined;
}

/** Look up the changed folder only while an index is cached. Several threads may share it. */
export function invalidateFileIndex(folder: () => string | undefined) {
  if (last && last.root === folder()) clearLast();
}

/** Files and folders of `root` named like "comp", or like "lib/comp" with the end of their folder: the closest first. */
export async function findFiles(root: string, query: string, mode?: "open"): Promise<FileEntry[]> {
  const now = Date.now();
  if (!last || last.root !== root || now - last.at > KEEP_MS) {
    clearLast();
    const entries = everyEntry(root);
    const current: NonNullable<typeof last> = { root, at: now, entries };
    current.timer = setTimeout(() => clearLast(current), KEEP_MS);
    current.timer.unref?.();
    last = current;
    entries.catch(() => clearLast(current));
  }
  const current = last;
  const typed = query.replace(/\\/g, "/").toLowerCase();
  let entries: FileEntry[];
  try {
    entries = await current.entries;
  } catch (err) {
    clearLast(current);
    throw err;
  }
  if (mode === "open") return quickOpen(root, entries, typed);
  const ranked = entries
    .map((entry) => ({ entry, rank: rankOf(entry, typed) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.entry.name.length - b.entry.name.length || a.entry.path.length - b.entry.path.length);
  return available(root, ranked);
}

/** Quick Open searches filenames, or paths when the query includes a directory. */
async function quickOpen(root: string, entries: FileEntry[], typed: string): Promise<FileEntry[]> {
  const query = typed.trim();
  if (!query) return [];
  const path = query.includes("/");
  const match = fuzzyMatcher(query);
  const ranked: { entry: FileEntry; score: number }[] = [];
  for (const entry of entries) {
    if (entry.kind !== "file") continue;
    const score = match(path ? entry.path.replace(/\\/g, "/") : entry.name);
    if (score !== null) ranked.push({ entry, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.entry.path.length - b.entry.path.length || a.entry.path.localeCompare(b.entry.path));
  return available(root, ranked);
}

/** Git can still track a deleted file. A cached name can have moved, changed
 * kind or become a link out of the project since the last keystroke. */
async function available(root: string, ranked: { entry: FileEntry }[]): Promise<FileEntry[]> {
  const found: FileEntry[] = [];
  for (let i = 0; i < ranked.length && found.length < MAX_FOUND; i += MAX_FOUND) {
    const batch = ranked.slice(i, i + MAX_FOUND);
    const present = await Promise.all(batch.map(async ({ entry }) => {
      try {
        const location = await locate(root, entry.path);
        if (location.path !== entry.path) return;
        const info = await lstat(location.real);
        if (entry.kind === "dir" ? info.isDirectory() : info.isFile()) return entry;
      } catch {
        // An unavailable file should not displace a valid match further down the list.
      }
    }));
    for (const entry of present) if (entry && found.length < MAX_FOUND) found.push(entry);
  }
  return found;
}

/** 0: the whole name, with or without its extension; 1: the start of the name; 2: further in it; -1: not in it. */
function rankOf({ path, name }: FileEntry, typed: string): number {
  const start = path.length - name.length;
  // What only names a folder on the way does not count: "lib" is not every file of lib.
  const at = path.toLowerCase().indexOf(typed, start - typed.length + 1);
  if (at === -1) return -1;
  if (at > start) return 2;
  const next = path[at + typed.length];
  return next === undefined || next === "." ? 0 : 1;
}

async function everyEntry(root: string): Promise<FileEntry[]> {
  const files = (await isGitRepo(root)) ? await gitFiles(root) : await diskFiles(root);
  const folders = new Set<string>();
  for (const file of files) {
    const parts = file.split("/");
    for (let depth = 1; depth < parts.length; depth++) folders.add(parts.slice(0, depth).join("/"));
  }
  const entry = (kind: FileEntry["kind"]) => (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, kind });
  return [...[...folders].map(entry("dir")), ...files.map(entry("file"))];
}

/** The files git follows or would add, not those it ignores. */
async function gitFiles(root: string): Promise<string[]> {
  const { stdout } = await git(root, ["ls-files", "-t", "-z", "--cached", "--others", "--exclude-standard"], { maxStdoutBytes: MAX_BYTES });
  // After the last "\0": nothing, or a path cut short. A file in conflict comes once per version.
  const limit = MAX_NAMES * 2;
  const seen = new Set<string>();
  let start = 0;
  while (seen.size < limit) {
    const end = stdout.indexOf("\0", start);
    if (end === -1) break;
    // Sparse checkouts can track many thousands of files outside the working tree.
    if (stdout[start] !== "S") seen.add(stdout.slice(start + 2, end));
    start = end + 1;
  }
  return [...seen];
}

/** The files on the disk, the folders nearest the top first. Links are not followed. */
async function diskFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [""];
  for (const folder of folders) {
    if (files.length + folders.length > MAX_NAMES) break;
    for (const e of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
      if (files.length + folders.length > MAX_NAMES) return files;
      if (e.isFile()) files.push(folder + e.name);
      else if (e.isDirectory() && !e.name.startsWith(".") && !SKIPPED.has(e.name)) folders.push(`${folder}${e.name}/`);
    }
  }
  return files;
}
