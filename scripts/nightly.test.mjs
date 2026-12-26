import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { head, sync } from "./nightly.mjs";

test("nightly follows commits and switches branches without touching local edits", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "nightly test "));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const dir = join(repo, "preview");
  const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  git("init", "-b", "main");
  const file = join(repo, "value");
  function commit(value) {
    writeFileSync(file, value);
    git("add", "value");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", value);
  }
  commit("first");
  const first = sync(repo, dir, "main");
  git("switch", "-c", "my/branch");
  commit("second");
  writeFileSync(file, "uncommitted");
  assert.notEqual(sync(repo, dir, "my/branch"), first);
  assert.equal(readFileSync(join(dir, "value"), "utf8"), "second");
  assert.equal(sync(repo, dir, "main"), first);
  assert.equal(readFileSync(join(dir, "value"), "utf8"), "first");
  assert.equal(readFileSync(file, "utf8"), "uncommitted");
  assert.throws(() => head(repo, "main~1"));
  assert.throws(() => head(repo, "missing"));
  assert.throws(() => sync(repo, repo, "main"));
});

test("Nightly manifest pairs a commit-specific installer with its signature", (t) => {
  const root = mkdtempSync(join(tmpdir(), "nightly manifest "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "apps/desktop/src-tauri/target/release/bundle/nsis");
  mkdirSync(dir, { recursive: true });
  const version = "0.7.0-nightly.g123456789abc";
  writeFileSync(join(root, "apps/desktop/package.json"), JSON.stringify({ version }));
  writeFileSync(join(dir, "Yume-setup.exe"), "binary");
  const run = () => execFileSync(process.execPath, [join(import.meta.dirname, "nightly-manifest.mjs")], {
    cwd: root, stdio: "pipe", env: { ...process.env, GITHUB_REPOSITORY: "owner/yume" },
  });
  assert.throws(run);
  writeFileSync(join(dir, "Yume-setup.exe.sig"), "signature\n");
  run();
  const data = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"));
  const name = "Yume-" + version + "-x64-setup.exe";
  assert.equal(data.version, version);
  assert.deepEqual(data.platforms["windows-x86_64"], {
    signature: "signature", url: "https://github.com/owner/yume/releases/download/nightly/" + name,
  });
  assert.equal(readFileSync(join(dir, name), "utf8"), "binary");
});
