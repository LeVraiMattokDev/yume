import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIGRATIONS, openDb } from "../src/db/index.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "yume-startup-perf-"));
  tempDirs.push(dir);
  return join(dir, "yume.db");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SQLite startup pragmas and indexes", () => {
  it("sets performance pragmas and creates indexes without bumping user_version", () => {
    const dbPath = tempDbPath();
    const { sqlite } = openDb(dbPath);
    try {
      expect(sqlite.pragma("synchronous", { simple: true })).toBe(1);
      expect(sqlite.pragma("temp_store", { simple: true })).toBe(2);
      expect(sqlite.pragma("cache_size", { simple: true })).toBe(-8000);
      expect(sqlite.pragma("wal_autocheckpoint", { simple: true })).toBe(1000);
      expect(sqlite.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);

      const indexes = (table: string) =>
        (sqlite.pragma(`index_list('${table}')`) as { name: string }[]).map((row) => row.name);

      expect(indexes("messages")).toContain("messages_open_state_idx");
      expect(indexes("events")).toContain("events_thread_type_seq_idx");
      expect(indexes("events")).toContain("events_turn_idx");
      expect(indexes("baku_routines")).toContain("baku_routines_due_idx");
    } finally {
      sqlite.close();
    }

    // Reopening should be idempotent.
    const reopened = openDb(dbPath);
    try {
      expect(reopened.sqlite.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
      expect(reopened.sqlite.pragma("synchronous", { simple: true })).toBe(1);
      expect(reopened.sqlite.pragma("cache_size", { simple: true })).toBe(-8000);
    } finally {
      reopened.sqlite.close();
    }
  });

  it("plans endCutReplies query using messages_open_state_idx", () => {
    const { sqlite } = openDb(":memory:");
    try {
      const messageIndexes = (sqlite.pragma("index_list('messages')") as { name: string }[]).map((row) => row.name);
      expect(messageIndexes).toContain("messages_open_state_idx");

      const plan = sqlite
        .prepare(
          `EXPLAIN QUERY PLAN SELECT id, parts, state FROM messages WHERE state IN ('streaming', 'error')
            AND (state = 'streaming' OR parts LIKE '%"status":"running"%' OR parts LIKE '%"status":"pending"%')`,
        )
        .all() as { detail: string }[];
      const details = plan.map((row) => row.detail).join(" | ");
      expect(details).toContain("messages_open_state_idx");
    } finally {
      sqlite.close();
    }
  });
});

describe("Store.hasThreads and SettingsService startup", () => {
  it("detects empty and non-empty thread tables including archived threads", () => {
    const { db, sqlite } = openDb(":memory:");
    try {
      const store = new Store(db);
      expect(store.hasThreads()).toBe(false);

      const project = store.createProject({ name: "Demo", path: tempDirs[0] ?? tmpdir() });
      const thread = store.createThread({
        projectId: project.id,
        providerId: "claude-code",
        model: null,
        mode: "approval-required",
        effort: null,
        cwd: project.path,
        worktree: null,
        parentThreadId: null,
      });
      expect(store.hasThreads()).toBe(true);

      store.updateThread(thread.id, { archivedAt: Date.now() });
      expect(store.hasThreads()).toBe(true);
    } finally {
      sqlite.close();
    }
  });

  it("initializes defaultMode using hasThreads for fresh vs existing DB", () => {
    const freshDb = openDb(":memory:");
    try {
      const store = new Store(freshDb.db);
      const listSpy = vi.spyOn(store, "listThreads");
      const settings = new SettingsService(store);
      expect(listSpy).not.toHaveBeenCalled();
      expect(settings.get().defaultMode).toBe("approval-required");
      expect(store.getSetting<{ defaultMode: string }>("settings")?.defaultMode).toBe("approval-required");
    } finally {
      freshDb.sqlite.close();
    }

    const existingDb = openDb(":memory:");
    try {
      const store = new Store(existingDb.db);
      const project = store.createProject({ name: "Existing", path: tmpdir() });
      const thread = store.createThread({
        projectId: project.id,
        providerId: "claude-code",
        model: null,
        mode: "auto-accept-edits",
        effort: null,
        cwd: project.path,
        worktree: null,
        parentThreadId: null,
      });
      store.updateThread(thread.id, { archivedAt: Date.now() });

      const listSpy = vi.spyOn(store, "listThreads");
      const settings = new SettingsService(store);
      expect(listSpy).not.toHaveBeenCalled();
      expect(settings.get().defaultMode).toBe("auto-accept-edits");
      expect(store.getSetting<{ defaultMode: string }>("settings")?.defaultMode).toBe("auto-accept-edits");
    } finally {
      existingDb.sqlite.close();
    }
  });

  it("caches Settings in memory and returns isolated shallow copies", () => {
    const { db, sqlite } = openDb(":memory:");
    try {
      const store = new Store(db);
      const settings = new SettingsService(store);
      const getSettingSpy = vi.spyOn(store, "getSetting");

      const first = settings.get();
      first.autoCompact = false;
      const second = settings.get();
      expect(second.autoCompact).toBe(true);
      expect(getSettingSpy).not.toHaveBeenCalled();

      const updated = settings.update({ defaultMode: "full-access", shareContext: false });
      expect(updated.defaultMode).toBe("full-access");
      updated.shareContext = true;

      const afterUpdate = settings.get();
      expect(afterUpdate.defaultMode).toBe("full-access");
      expect(afterUpdate.shareContext).toBe(false);
      expect(getSettingSpy).not.toHaveBeenCalled();
    } finally {
      sqlite.close();
    }
  });
});
