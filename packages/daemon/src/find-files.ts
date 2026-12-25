import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { FileEntry } from "@yume/protocol";
import { git, isGitRepo } from "./git.ts";

const MAX_FOUND = 40;
/** What is read of a very large repository, and of a folder without git: a home folder can hold millions of files. */
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_NAMES = 20_000;
/** Without git to say what to leave out: folders nobody looks for a file in. */
const SKIPPED = new Set(["node_modules", "AppData", "Library"]);
const KEEP_MS = 10_000;

/** The last folder searched: a name comes letter by letter, the files are listed once. */
let last: { root: string; at: number; entries: Promise<FileEntry[]> } | undefined;

/** Files and folders of `root` named like "comp", or like "lib/comp" with the end of their folder: the closest first. */
export async function findFiles(root: string, query: string): Promise<FileEntry[]> {
  if (last?.root !== root || Date.now() - last.at > KEEP_MS) last = { root, at: Date.now(), entries: everyEntry(root) };
  const typed = query.replace(/\\/g, "/").toLowerCase();
  return (await last.entries)
    .map((entry) => ({ entry, rank: rankOf(entry, typed) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.entry.name.length - b.entry.name.length || a.entry.path.length - b.entry.path.length)
    .slice(0, MAX_FOUND)
    .map(({ entry }) => entry);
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
  const { stdout } = await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxStdoutBytes: MAX_BYTES });
  // After the last "\0": nothing, or a path cut short. A file in conflict comes once per version.
  return [...new Set(stdout.split("\0").slice(0, -1))];
}

/** The files on the disk, the folders nearest the top first. Links are not followed. */
async function diskFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [""];
  for (const folder of folders) {
    if (files.length + folders.length > MAX_NAMES) break;
    for (const e of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
      if (e.isFile()) files.push(folder + e.name);
      else if (e.isDirectory() && !e.name.startsWith(".") && !SKIPPED.has(e.name)) folders.push(`${folder}${e.name}/`);
    }
  }
  return files;
}
