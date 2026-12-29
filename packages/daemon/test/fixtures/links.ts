import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Windows keeps links to files for administrators and developer mode; junctions to folders are free. */
export const canLinkFiles = (() => {
  const dir = mkdtempSync(join(tmpdir(), "yume-link-"));
  try {
    symlinkSync(join(dir, "target"), join(dir, "link"));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
