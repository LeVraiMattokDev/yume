import { call } from "../state/store.ts";

/** Pictures already read, by path. */
const read = new Map<string, Promise<string | null>>();
const KEPT = 20;

/** A picture sent with a message, as a data URL; null when it cannot be shown. */
export function sentPicture(threadId: string, path: string): Promise<string | null> {
  const before = read.get(path);
  if (before) return before;
  const names = path.split(/[\\/]/);
  const file = names.slice(names.lastIndexOf(threadId) + 1).join("/");
  const picture = call("attachments.read", { threadId, file }, 60_000).then(
    (p) => (p.kind === "image" && p.dataUrl ? p.dataUrl : null),
    () => {
      // Asked again next time: the computer may be back.
      read.delete(path);
      return null;
    },
  );
  read.set(path, picture);
  if (read.size > KEPT) read.delete(read.keys().next().value!);
  return picture;
}
