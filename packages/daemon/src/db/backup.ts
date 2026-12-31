import { copyFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type Database from "better-sqlite3";

/** Next to the database: `yume.sqlite.v9.bak` is what it was before leaving version 9. */
export const backupPath = (path: string, version: number) => `${path}.v${version}.bak`;

/**
 * Copies the database before a new version of Yume changes it.
 * Copied as a file, which takes a fraction of a second where VACUUM INTO takes several: the app does not wait long for its daemon.
 */
export function backUp(sqlite: Database.Database, path: string, version: number) {
  const target = backupPath(path, version);
  const partial = `${target}.tmp`;
  rmSync(partial, { force: true });
  // An open reader can hold its snapshot indefinitely. Take the live backup path
  // immediately instead of blocking startup for the full write timeout.
  const timeout = sqlite.pragma("busy_timeout", { simple: true });
  let busy: number;
  try {
    sqlite.pragma("busy_timeout = 0");
    busy = (sqlite.pragma("wal_checkpoint(TRUNCATE)") as [{ busy: number }])[0].busy;
  } finally {
    sqlite.pragma(`busy_timeout = ${timeout}`);
  }
  try {
    // Another program reads the database: its file alone does not hold everything.
    if (busy) sqlite.prepare("VACUUM INTO ?").run(partial);
    else copyFileSync(path, partial);
    renameSync(partial, target);
  } catch (err) {
    rmSync(partial, { force: true });
    throw err;
  }
}

/** Once the database has left `version` for good, its copy is the only one worth keeping. */
export function dropOlderCopies(path: string, version: number) {
  const prefix = `${basename(path)}.v`;
  for (const name of readdirSync(dirname(path))) {
    if (name.startsWith(prefix) && /^\d+\.bak$/.test(name.slice(prefix.length)) && name !== basename(backupPath(path, version))) rmSync(join(dirname(path), name), { force: true });
  }
}
