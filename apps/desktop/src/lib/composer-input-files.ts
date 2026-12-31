import type { FileEntry } from "@yume/protocol";
import { matchEntries } from "./composer-input.ts";

/** One request per folder or query. A new request starts empty, even before React retires the old listener. */
export function mentionLookup(load: (() => Promise<FileEntry[]>) | null, delay = 0) {
  let entries: FileEntry[] | undefined = load ? undefined : [];
  let pending: Promise<FileEntry[]> | undefined;
  const subscribe = (notify: () => void) => {
    if (!load || entries) return () => {};
    let active = true;
    const start = () => {
      pending ??= load().catch(() => []);
      void pending.then((result) => {
        if (!active) return;
        entries = result;
        notify();
      });
    };
    const timer = delay ? setTimeout(start, delay) : undefined;
    if (!delay) start();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  };
  return { subscribe, read: () => entries };
}

/** Current folder first, then matches from the rest of the project. Undefined means still looking. */
export function mentionFiles(listed: FileEntry[] | undefined, found: FileEntry[] | undefined, partial: string) {
  const here = matchEntries((listed ?? []).filter((e) => e.kind === "dir" || e.kind === "file"), partial);
  const paths = new Set(here.map((e) => e.path));
  const below = matchEntries(found ?? [], partial).filter((e) => !paths.has(e.path));
  return { entries: [...here, ...below], pending: listed === undefined || found === undefined };
}

/** A pending search with no choices must not turn Enter into a send. */
export function completionKey(
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">,
  hasItems: boolean,
  pending: boolean,
) {
  if (e.shiftKey) return null;
  if (e.key === "Enter") return hasItems ? "pick" : pending ? "wait" : null;
  if (e.key === "Tab" && hasItems && !e.ctrlKey && !e.altKey && !e.metaKey) return "pick";
  return null;
}
