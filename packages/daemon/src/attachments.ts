import { basename, join } from "node:path";
import { newId } from "./store.ts";

/** Where a file sent with a message is kept. A folder for each one: it keeps its own name, which a site may be given as it is. */
export function attachmentPath(dataDir: string, threadId: string, name: string): string {
  const safe = basename(name).replace(/[^\p{L}\p{M}\p{N}_.\- ]+/gu, "_").slice(-120);
  return join(dataDir, "attachments", threadId, newId("att").slice(-8), /^[. ]*$/.test(safe) ? "file" : safe);
}
