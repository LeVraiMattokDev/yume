import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { ReturnedFile } from "@yume/protocol";
import { RpcError } from "./errors.ts";
import type { StoredAttachment } from "./providers/types.ts";
import { newId } from "./store.ts";

/** Where a file sent with a message is kept. A folder for each one: it keeps its own name, which a site may be given as it is. */
export function attachmentPath(dataDir: string, threadId: string, name: string): string {
  const safe = basename(name).replace(/[^\p{L}\p{M}\p{N}_.\- ]+/gu, "_").slice(-120);
  return join(dataDir, "attachments", threadId, newId("att").slice(-8), /^[. ]*$/.test(safe) ? "file" : safe);
}

type SavedFile = Omit<StoredAttachment, "isImage">;
const unreadable = (file: SavedFile) => new RpcError("conflict", `Could not read attachment: ${file.name}`);

/** Before promoting a queued message, check its files without loading their contents into the daemon. */
export function checkAttachment(file: SavedFile) {
  try {
    const stat = statSync(file.path);
    if (stat.isFile() && stat.size === file.size) return accessSync(file.path, constants.R_OK);
  } catch {
    // Missing and unreadable files both leave the message in the queue.
  }
  throw unreadable(file);
}

/** A retry or a draft needs all the original bytes. The file may change during the read too. */
export function readAttachment(file: SavedFile): ReturnedFile {
  checkAttachment(file);
  let data;
  try {
    data = readFileSync(file.path);
  } catch {
    throw unreadable(file);
  }
  if (data.length !== file.size) throw unreadable(file);
  return { name: file.name, mime: file.mime, size: file.size, dataBase64: data.toString("base64") };
}
