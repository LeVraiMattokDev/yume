import type { FileEntry } from "@yume/protocol";

/** A folder of the tree: its entries once listed, while listing, or why it could not be. */
export type Folder = { entries: FileEntry[]; truncated: boolean } | "loading" | { error: string };

/** A note's text is "loading", "more", "deep" (past MAX_DEPTH) or a listing error. */
export type Row = { kind: "entry"; entry: FileEntry; depth: number } | { kind: "note"; key: string; depth: number; text: string };

/** Deeper folders are not drawn: no real project nests this far, a loop the daemon missed does. */
export const MAX_DEPTH = 48;

/**
 * The open part of the tree as a flat list of rows. A folder is drawn once per branch: a path
 * already on the way down (a link back to a parent, from a daemon that did not mark it) stops there,
 * and so does a branch deeper than MAX_DEPTH, so a loop can never recurse forever.
 */
export function flatten(folders: Map<string, Folder>, open: Set<string>): Row[] {
  const out: Row[] = [];
  const way = new Set<string>();
  const walk = (path: string, depth: number) => {
    const folder = folders.get(path);
    if (!folder || folder === "loading") {
      if (depth > 0) out.push({ kind: "note", key: `${path}:loading`, depth, text: "loading" });
      return;
    }
    if ("error" in folder) {
      out.push({ kind: "note", key: `${path}:error`, depth, text: folder.error });
      return;
    }
    way.add(path);
    for (const entry of folder.entries) {
      out.push({ kind: "entry", entry, depth });
      if (entry.kind !== "dir" || !open.has(entry.path) || way.has(entry.path)) continue;
      if (depth + 1 > MAX_DEPTH) out.push({ kind: "note", key: `${entry.path}:deep`, depth: depth + 1, text: "deep" });
      else walk(entry.path, depth + 1);
    }
    way.delete(path);
    if (folder.truncated) out.push({ kind: "note", key: `${path}:more`, depth, text: "more" });
  };
  walk("", 0);
  return out;
}

/** Rows a click cannot open: links out of the project or back up, pipes and devices. */
export const inert = (entry: FileEntry) => entry.kind === "outside" || entry.kind === "loop" || entry.kind === "special";
