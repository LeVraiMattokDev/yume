import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { ProxyPipe } from "../gateway/proxy-pipe.mjs";
import { helperOverrideAllowed, loadOrCreateMaster, vaultDir, vaultHasData, wantsFileFallback } from "../gateway/store.mjs";

test("Linux vault directory follows XDG_DATA_HOME", { skip: process.platform === "win32" }, () => {
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = "/tmp/yume-xdg";
  try {
    assert.equal(vaultDir(), join("/tmp/yume-xdg", "yume-vault"));
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
  }
});

test("does not mint a new master key when vault data already exists", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-vault-keep-"));
  writeFileSync(join(dir, "grants.sqlite"), "existing");
  assert.equal(vaultHasData(dir), true);
  assert.throws(
    () => loadOrCreateMaster({ dir, fileFallback: true, env: { ...process.env, YUME_VAULT_TEST: "1" } }),
    /Refusing to create a new key/,
  );
});

test("reuses an existing 0600 master key", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-vault-reuse-"));
  const key = randomBytes(32);
  writeFileSync(join(dir, "master.key"), key, { mode: 0o600 });
  const loaded = loadOrCreateMaster({ dir, fileFallback: true, env: { ...process.env, YUME_VAULT_TEST: "1" } });
  assert.equal(loaded.backend, "file");
  assert.deepEqual(loaded.master, key);
});

test("YUME_VAULT_KEY_HELPER is ignored outside tests", { skip: process.platform === "win32" }, () => {
  assert.equal(helperOverrideAllowed({}), false);
  assert.equal(helperOverrideAllowed({ YUME_VAULT_TEST: "1" }), true);
  const dir = mkdtempSync(join(tmpdir(), "yume-vault-helper-"));
  const loaded = loadOrCreateMaster({
    dir,
    fileFallback: true,
    env: { YUME_VAULT_KEY_HELPER: "/bin/false" },
  });
  assert.equal(loaded.backend, "file");
  assert.equal(loaded.master.length, 32);
});

test("file fallback requires exact YUME_VAULT_FILE_FALLBACK=1", () => {
  assert.equal(wantsFileFallback({ env: {} }), false);
  assert.equal(wantsFileFallback({ env: { YUME_VAULT_FILE_FALLBACK: "" } }), false);
  assert.equal(wantsFileFallback({ env: { YUME_VAULT_FILE_FALLBACK: "0" } }), false);
  assert.equal(wantsFileFallback({ env: { YUME_VAULT_FILE_FALLBACK: "false" } }), false);
  assert.equal(wantsFileFallback({ env: { YUME_VAULT_FILE_FALLBACK: "1" } }), true);
  assert.equal(wantsFileFallback({ selfTest: true, env: {} }), true);
});

test("a timed-out admin reply cannot satisfy the next request", async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => {
    child.emit("exit", 1);
  };
  const pipe = new ProxyPipe(child);
  const first = pipe.ask({ action: "/list" }, 40);
  await assert.rejects(first, /Proxy unavailable/);
  child.stdout.write('{"ok":true,"grants":[{"id":"late"}]}\n');
  await assert.rejects(pipe.ask({ action: "/revoke", id: "x" }, 40), /Proxy unavailable/);
  assert.equal(pipe.closed, true);
});
