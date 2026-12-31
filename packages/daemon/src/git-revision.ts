import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { GitFileChange } from "@yume/protocol";

/**
 * The status record includes the branch, HEAD, index objects, modes and names.
 * Two edits can still have exactly the same record and line counts. Include the
 * on-disk identities and change times without reading large files on every poll.
 */
export async function workingRevision(cwd: string, prefix: string, porcelain: string, files: GitFileChange[]): Promise<string> {
  const root = await realpath(cwd);
  const dir = await lstat(root, { bigint: true });
  const hash = createHash("sha256");
  hash.update(root).update("\0").update([dir.dev, dir.ino, dir.birthtimeNs].join(":")).update("\0").update(porcelain);
  // Limit concurrent disk lookups. Keep the order from Git, independent of IO completion order.
  for (let i = 0; i < files.length; i += 48) {
    const stats = await Promise.all(files.slice(i, i + 48).map(async (file) => {
      try {
        const s = await lstat(join(root, file.path.slice(prefix.length)), { bigint: true });
        return [s.dev, s.ino, s.mode, s.size, s.birthtimeNs, s.ctimeNs, s.mtimeNs].join(":");
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") return code;
        throw e;
      }
    }));
    for (const value of stats) hash.update("\0").update(value);
  }
  return hash.digest("hex");
}
