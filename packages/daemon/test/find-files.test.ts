import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findFiles } from "../src/find-files.ts";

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
});
