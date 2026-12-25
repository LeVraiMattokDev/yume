import type { FileEntry, GitFileChange } from "@yume/protocol";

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

/** Arrow keys of the tree, from the row at `i`: where to go, "toggle" to open or close its folder, null for another key. */
export function treeStep(key: string, rows: { entry: FileEntry; depth: number }[], i: number, open: Set<string>): number | "toggle" | null {
  const { entry, depth } = rows[i]!;
  const isOpen = entry.kind === "dir" && open.has(entry.path);
  switch (key) {
    case "ArrowDown":
      return Math.min(i + 1, rows.length - 1);
    case "ArrowUp":
      return Math.max(i - 1, 0);
    case "Home":
      return 0;
    case "End":
      return rows.length - 1;
    case "ArrowRight":
      if (entry.kind === "dir" && !isOpen) return "toggle";
      return (rows[i + 1]?.depth ?? 0) > depth ? i + 1 : i;
    case "ArrowLeft":
      if (isOpen) return "toggle";
      return depth > 0 ? rows.findLastIndex((r, j) => j < i && r.depth < depth) : i;
    default:
      return null;
  }
}

/** What changed, by its path in the tree, and the folders that lead to it. A deleted file has no row there. */
export function changesIn(files: GitFileChange[], prefix: string) {
  const changed = new Map(files.filter((f) => f.status !== "deleted").map((f) => [f.path.slice(prefix.length), f.status]));
  const leading = new Set([...changed.keys()].flatMap((path) => path.split("/").map((_, i, names) => names.slice(0, i).join("/"))));
  return { changed, leading };
}

/** Rows a click cannot open: links out of the project or back up, pipes and devices. */
export const inert = (entry: FileEntry) => entry.kind === "outside" || entry.kind === "loop" || entry.kind === "special";
