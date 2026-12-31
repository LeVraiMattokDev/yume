import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupPath } from "../src/db/backup.ts";
import { MIGRATIONS, openDb } from "../src/db/index.ts";

describe("the copy made before a migration", () => {
  let dir: string;
  let path: string;
  const latest = MIGRATIONS.length;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-backup-"));
    path = join(dir, "yume.sqlite");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** A database left by an older version, with a project. Left open, its last writes are still in the WAL. */
  const older = (version: number) => {
    const db = new Database(path);
    db.pragma("journal_mode = WAL");
    for (const sql of MIGRATIONS.slice(0, version)) db.exec(sql);
    db.exec(`INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'Shop', '/shop', 1, 1); PRAGMA user_version = ${version};`);
    return db;
  };
  const copies = () => readdirSync(dir).filter((name) => /\.(bak|tmp)$/.test(name));
  const read = (file: string) => {
    const db = new Database(file, { readonly: true });
    const found = { version: db.pragma("user_version", { simple: true }), projects: db.prepare("SELECT name FROM projects").pluck().all(), intact: db.pragma("integrity_check", { simple: true }) };
    db.close();
    return found;
  };

  it("holds the database as it was, and replaces the one of the migration before", () => {
    older(8).close();
    writeFileSync(backupPath(path, 5), "older copy");
    writeFileSync(`${path}.mine.bak`, "made by the user");
    openDb(path).sqlite.close();
    expect(copies()).toEqual(["yume.sqlite.mine.bak", "yume.sqlite.v8.bak"]);
    expect(read(backupPath(path, 8))).toEqual({ version: 8, projects: ["Shop"], intact: "ok" });
    expect(read(path)).toMatchObject({ version: latest, projects: ["Shop"] });
  });

  it("is whole while another program reads the database", () => {
    const reader = older(8);
    reader.exec("BEGIN; SELECT * FROM projects;");
    const writer = new Database(path);
    writer.exec("INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('q', 'Blog', '/blog', 1, 1)");
    writer.close();
    const begun = performance.now();
    try {
      const { sqlite } = openDb(path);
      try {
        expect(sqlite.pragma("busy_timeout", { simple: true })).toBe(5000);
      } finally {
        sqlite.close();
      }
    } finally {
      reader.close();
    }
    // The full write timeout is for other writers, not for readers keeping a snapshot open.
    expect(performance.now() - begun).toBeLessThan(4000);
    expect(read(backupPath(path, 8))).toEqual({ version: 8, projects: ["Shop", "Blog"], intact: "ok" });
  });

  it("stays the one of the last version that worked until every migration has passed", () => {
    older(8).close();
    writeFileSync(backupPath(path, 5), "older copy");
    MIGRATIONS.push("CREATE TABLE half (id TEXT)", "INSERT INTO missing VALUES (1)");
    try {
      // The first new migrations pass, the last one does not. The user tries twice.
      for (let i = 0; i < 2; i++) expect(() => openDb(path)).toThrow("missing");
      expect(copies()).toEqual(["yume.sqlite.v5.bak", "yume.sqlite.v8.bak"]);
      for (const file of [path, backupPath(path, 8)]) expect(read(file)).toEqual({ version: 8, projects: ["Shop"], intact: "ok" });
    } finally {
      MIGRATIONS.splice(latest);
    }
    // The next version of Yume mends it.
    openDb(path).sqlite.close();
    expect(read(path)).toMatchObject({ version: latest, projects: ["Shop"] });
    expect(copies()).toEqual(["yume.sqlite.v8.bak"]);
    expect(read(backupPath(path, 8))).toMatchObject({ version: 8 });
  });

  it("is not made for a new database, nor for one that is up to date", () => {
    openDb(path).sqlite.close();
    openDb(path).sqlite.close();
    expect(copies()).toEqual([]);
  });

  it("does not keep Yume from starting when it cannot be made", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    older(8).close();
    writeFileSync(backupPath(path, 5), "older copy");
    // Something that cannot be replaced stands in its place.
    mkdirSync(join(backupPath(path, 8), "folder"), { recursive: true });
    openDb(path).sqlite.close();
    expect(error).toHaveBeenCalledOnce();
    expect(read(path)).toMatchObject({ version: latest, projects: ["Shop"] });
    expect(existsSync(`${backupPath(path, 8)}.tmp`)).toBe(false);
    // The only copy there is.
    expect(existsSync(backupPath(path, 5))).toBe(true);
  });
});
