import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findFiles } from "../src/find-files.ts";
import { startDaemon } from "./fixtures/daemon.ts";

const FILES = [
  "README.md",
  "apps/web/src/components/Composer.tsx",
  "apps/web/src/components/ComposerHint.tsx",
  "apps/web/src/lib/composer-input.ts",
  "apps/web/src/lib/store.test.ts",
  "apps/web/src/lib/store.ts",
  "docs/decompose.md",
  "docs/store/plan.md",
  "node_modules/composer/index.js",
];

describe("finding a file by its name", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-find-"));
  const plain = join(dir, "plain");
  const repo = join(dir, "repo");
  const found = async (root: string, query: string) => (await findFiles(root, query)).map((e) => (e.kind === "dir" ? `${e.path}/` : e.path));

  beforeAll(() => {
    for (const root of [plain, repo]) {
      for (const file of FILES) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), "");
      }
    }
    symlinkSync(dir, join(plain, "docs", "up"), "junction");
    writeFileSync(join(repo, ".gitignore"), "node_modules\n");
    execFileSync("git", ["init", "--quiet"], { cwd: repo });
    execFileSync("git", ["add", "apps"], { cwd: repo });
  });
  afterAll(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  it.each([
    ["with git", repo],
    ["without git", plain],
  ])("looks in every folder %s, the closest name first", async (_, root) => {
    expect(await found(root, "comp")).toEqual([
      "apps/web/src/components/",
      "apps/web/src/components/Composer.tsx",
      "apps/web/src/components/ComposerHint.tsx",
      "apps/web/src/lib/composer-input.ts",
      "docs/decompose.md",
    ]);
    expect(await found(root, "store")).toEqual(["docs/store/", "apps/web/src/lib/store.ts", "apps/web/src/lib/store.test.ts"]);
    expect(await found(root, "nothing")).toEqual([]);
  });

  it("takes the end of the folder too", async () => {
    expect(await found(repo, "lib/comp")).toEqual(["apps/web/src/lib/composer-input.ts"]);
    expect(await found(repo, "LIB\\store")).toEqual(["apps/web/src/lib/store.ts", "apps/web/src/lib/store.test.ts"]);
    // The folder alone is not every file below it.
    expect(await found(repo, "docs")).toEqual(["docs/"]);
  });

  it.each([repo, plain])("finds abbreviations in Quick Open without changing @ mentions in %s", async (root) => {
    const open = async (q: string) => (await findFiles(root, q, "open")).map((e) => e.path);
    expect(await open("CmpTsx")).toEqual(["apps/web/src/components/Composer.tsx", "apps/web/src/components/ComposerHint.tsx"]);
    expect(await open("LIB\\strts")).toEqual(["apps/web/src/lib/store.ts", "apps/web/src/lib/store.test.ts"]);
    expect(await open("store")).toEqual(["apps/web/src/lib/store.ts", "apps/web/src/lib/store.test.ts"]);
    expect(await open("readme")).toEqual(["README.md"]);
    expect(await open("docs")).toEqual([]);
    expect(await open("index")).toEqual([]);
    expect(await open("  ")).toEqual([]);
    expect(await found(root, "CmpTsx")).toEqual([]);
  });

  it("omits unpopulated sparse paths without trimming spaces or status letters from names", async () => {
    const root = join(dir, "sparse");
    mkdirSync(root);
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    for (const name of ["H file", "S file", " file", "absent-file"]) writeFileSync(join(root, name), "");
    execFileSync("git", ["add", "."], { cwd: root });
    execFileSync("git", ["update-index", "--skip-worktree", "absent-file"], { cwd: root });
    unlinkSync(join(root, "absent-file"));
    writeFileSync(join(root, "new file"), "");
    expect((await found(root, "file")).sort()).toEqual([" file", "H file", "S file", "new file"]);
  });

  it("only opens files that still exist, including after an unstaged deletion or a directory replacement", async () => {
    const root = join(dir, "changed");
    mkdirSync(root);
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    for (const file of ["item.txt", "item-directory", "item-current.txt", "item-deleted.txt"]) {
      writeFileSync(join(root, file), "old");
    }
    execFileSync("git", ["add", "."], { cwd: root });
    unlinkSync(join(root, "item-deleted.txt"));
    const open = async () => (await findFiles(root, "item", "open")).map((e) => e.path);
    expect(await open()).not.toContain("item-deleted.txt");
    unlinkSync(join(root, "item.txt"));
    unlinkSync(join(root, "item-directory"));
    mkdirSync(join(root, "item-directory"));
    expect(await open()).toEqual(["item-current.txt"]);
    expect(await found(root, "item")).toEqual(["item-current.txt"]);
  });

  it("does not mention deleted folders or a file now behind a link out of the project", async () => {
    const root = join(dir, "mentions");
    const linked = join(dir, "elsewhere");
    mkdirSync(linked);
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "one.txt"), "");
    writeFileSync(join(linked, "one.txt"), "outside");
    expect(await found(root, "docs")).toEqual(["docs/"]);
    expect(await found(root, "one")).toEqual(["docs/one.txt"]);
    await rm(join(root, "docs"), { recursive: true });
    expect(await found(root, "docs")).toEqual([]);
    symlinkSync(linked, join(root, "docs"), "junction");
    expect(await found(root, "one")).toEqual([]);
  });

  it("refreshes cached file searches immediately when a different thread edits the same folder", async () => {
    const daemon = await startDaemon();
    const client = await daemon.connect();
    try {
      const path = join(daemon.dir, "app");
      mkdirSync(path);
      const { id: projectId } = await client.call("projects.create", { name: "App", path });
      const thread = () => client.call("threads.create", { projectId, providerId: "mock", workspace: "root" });
      const { id: threadId } = await thread();
      const other = await thread();
      const open = () => client.call("files.find", { threadId, query: "newfile", mode: "open" });
      expect(await open()).toEqual([]);
      writeFileSync(join(path, "NewFile.ts"), "");
      daemon.bus.publish({ type: "git.changed", threadId: other.id });
      expect(await open()).toMatchObject([{ path: "NewFile.ts" }]);
      expect(await client.call("files.find", { projectId, query: "newfile" })).toMatchObject([{ path: "NewFile.ts" }]);
    } finally {
      client.ws.close();
      await daemon.stop();
    }
  });

  it("applies the limit after ranking even when many folders match", async () => {
    const many = join(dir, "many");
    for (let i = 0; i < 100; i++) {
      const folder = join(many, "hit" + i);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "hit-long-" + i + ".md"), "");
    }
    writeFileSync(join(many, "hit.md"), "");
    const opened = await findFiles(many, "hit", "open");
    expect(opened).toHaveLength(40);
    expect(opened[0]?.path).toBe("hit.md");
    expect(opened.every((e) => e.kind === "file")).toBe(true);
    // The highest-ranked page can disappear while the folder index is warm.
    for (const entry of opened) unlinkSync(join(many, entry.path));
    const remaining = await findFiles(many, "hit", "open");
    expect(remaining).toHaveLength(40);
    expect(remaining.every((e) => !opened.some((o) => o.path === e.path))).toBe(true);
  });
});
