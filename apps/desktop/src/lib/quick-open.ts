import type { FileEntry, GitStatus } from "@yume/protocol";
import { basename } from "./format.ts";

/** Search relative paths. A copied location can also include a line and a column. */
export function fileQuery(input: string): { query: string; line?: number } {
  const query = input.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  // Keep the search stable while typing the line or column, including the first ':' or '#'.
  const match = /(?::|#L)(\d+)(?::\d*)?$|(?:[:#]|#L)$/i.exec(query);
  if (!match?.index || /^[a-z]:$/i.test(query)) return { query };
  const path = query.slice(0, match.index);
  if (!match[1]) return { query: path };
  const line = Number(match[1]);
  return Number.isSafeInteger(line) && line > 0 ? { query: path, line } : { query };
}

/** Different directories can contain the same filename. Keep the chosen path when only its line changes. */
export function activeFileAfterEdit(active: string | undefined, before: string, after: string): string | undefined {
  return fileQuery(before).query === fileQuery(after).query ? active : undefined;
}

/** Before typing, offer changed files in this folder first, then the files at its root. */
export function startingFiles(git: Pick<GitStatus, "files" | "prefix"> | undefined, root: FileEntry[]): FileEntry[] {
  const prefix = git?.prefix ?? "";
  const unique = new Map<string, FileEntry>();
  for (const change of git?.files ?? []) {
    if (change.status === "deleted" || !change.path.startsWith(prefix)) continue;
    const path = change.path.slice(prefix.length);
    if (path) unique.set(path, { name: basename(path), path, kind: "file" });
    if (unique.size === 12) break;
  }
  for (const file of root) {
    if (unique.size === 12) break;
    if (file.kind === "file" && !unique.has(file.path)) unique.set(file.path, file);
  }
  return [...unique.values()];
}
