import type { GitFileChange } from "@yume/protocol";

/**
 * Files of the next commit: all but the ones the user left out, so that a file the agent changes meanwhile is in.
 * `paths` is what to ask the daemon for, undefined for everything: only then can git end a merge.
 */
export function pickFiles(files: GitFileChange[], leftOut: ReadonlySet<string>): { count: number; paths?: string[] } {
  const paths = files.map((f) => f.path).filter((path) => !leftOut.has(path));
  return paths.length === files.length ? { count: paths.length } : { count: paths.length, paths };
}

/** The same choice with one file put in or left out. */
export function toggleFile(leftOut: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(leftOut);
  if (!next.delete(path)) next.add(path);
  return next;
}
