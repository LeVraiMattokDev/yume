import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Vault directory: LocalAppData on Windows, XDG data on Linux. */
export function vaultDir({ test = false, env = process.env } = {}) {
  if (test) return join(tmpdir(), `YumeVault-test-${randomBytes(8).toString("hex")}`);
  if (platform() === "win32") {
    const local = env.LOCALAPPDATA || join(env.USERPROFILE || homedir(), "AppData", "Local");
    return join(local, "YumeVault");
  }
  const xdg = env.XDG_DATA_HOME || join(env.HOME || homedir(), ".local", "share");
  return join(xdg, "yume-vault");
}

export function lockVaultDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Windows uses ACLs from the PowerShell vault.
  }
  if (platform() === "win32") return;
  for (const name of ["master.key", "master.dpapi", "grants.sqlite", "grants.sqlite-journal", "grants.sqlite-wal", "grants.sqlite-shm"]) {
    const path = join(dir, name);
    if (!existsSync(path)) continue;
    try {
      chmodSync(path, 0o600);
    } catch {
      // The next start tries again.
    }
  }
}

export function vaultHasData(dir) {
  return ["grants.sqlite", "master.key", "master.dpapi"].some((name) => existsSync(join(dir, name)));
}

function inTest(env = process.env) {
  return env.YUME_VAULT_TEST === "1" || env.NODE_TEST_CONTEXT !== undefined;
}

export function helperPath(env = process.env) {
  if (inTest(env) && env.YUME_VAULT_KEY_HELPER) return env.YUME_VAULT_KEY_HELPER;
  const names = platform() === "win32" ? ["yume-vault-key.exe"] : ["yume-vault-key"];
  const roots = [
    here,
    join(here, "..", "apps", "desktop", "src-tauri", "target", "debug"),
    join(here, "..", "apps", "desktop", "src-tauri", "target", "release"),
  ];
  for (const root of roots) {
    for (const name of names) {
      const path = join(root, name);
      try {
        lstatSync(path);
        return path;
      } catch (err) {
        if (!err || err.code !== "ENOENT") throw err;
      }
    }
  }
  return null;
}

function readKeyFile(path) {
  const buf = readFileSync(path);
  if (buf.length !== 32) throw new Error("Vault master key file is unreadable.");
  return Buffer.from(buf);
}

function writeKeyFile(path, key) {
  writeFileSync(path, key, { mode: 0o600, flag: "wx" });
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows
  }
}

function refuseNewKey(dir) {
  if (vaultHasData(dir)) {
    throw new Error("Vault data already exists and the master key could not be read. Refusing to create a new key.");
  }
}

function warnFileFallback() {
  console.error("Warning: Secret Service is unavailable. Using a 0600 file store for the vault master key.");
}

function fileMaster(dir) {
  const path = join(dir, "master.key");
  if (existsSync(path)) return { backend: "file", master: readKeyFile(path) };
  refuseNewKey(dir);
  const master = randomBytes(32);
  writeKeyFile(path, master);
  return { backend: "file", master };
}

const SECRET_ATTRS = ["service", "ch.mattok.yume.vault", "username", "master", "target", "default"];

function helperMaster(dir, fileFallback, env, helper) {
  const selected = helper === undefined ? helperPath(env) : helper;
  if (!selected) return null;
  const helperPathUsed = selected;
  const args = ["--dir", dir];
  if (fileFallback) args.push("--file-fallback");
  const result = spawnSync(helperPathUsed, args, { encoding: "utf8", timeout: 15000 });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) {
    const detail = (result.stderr || "").trim();
    throw new Error(detail || "Vault key helper failed.");
  }
  const line = (result.stdout || "").trim();
  const master = Buffer.from(line, "base64");
  if (master.length !== 32) throw new Error("Vault key helper returned an unreadable master key.");
  const reported = /backend=([a-z-]+)/.exec(result.stderr || "");
  return { backend: reported ? reported[1] : fileFallback ? "file" : platform() === "linux" ? "secret-service" : "dpapi", master };
}

function secretToolLookup() {
  const lookup = spawnSync("secret-tool", ["lookup", ...SECRET_ATTRS], {
    encoding: "utf8",
    timeout: 8000,
  });
  if (lookup.error && lookup.error.code === "ENOENT") return { available: false };
  if (lookup.status === 0 && lookup.stdout) {
    const master = Buffer.from(lookup.stdout.trim(), "hex");
    if (master.length !== 32) throw new Error("Secret Service master key is unreadable.");
    return { available: true, master };
  }
  const stderr = (lookup.stderr || "").toLowerCase();
  if (lookup.status === 1 && !lookup.stdout && !stderr) return { available: true };
  if (lookup.error || lookup.status === null) return { available: false };
  throw new Error("Secret Service lookup failed.");
}

function secretToolCreate(dir) {
  refuseNewKey(dir);
  const master = randomBytes(32);
  const stored = spawnSync(
    "secret-tool",
    ["store", "--label=Yume vault master", ...SECRET_ATTRS, "application", "rust-keyring"],
    { encoding: "utf8", input: master.toString("hex"), timeout: 8000 },
  );
  if (stored.status !== 0) throw new Error("Secret Service could not store the vault master key.");
  return { backend: "secret-service", master };
}

export function wantsFileFallback({ selfTest = false, env = process.env } = {}) {
  return selfTest || env.YUME_VAULT_FILE_FALLBACK === "1";
}

/**
 * Load or create the 32-byte master key. Never logs the key.
 * Linux prefers Secret Service. A 0600 file store is used only when fallback is
 * explicit, and never to mint a replacement key over existing vault data.
 */
export function loadOrCreateMaster({ dir, fileFallback = false, env = process.env, helper } = {}) {
  lockVaultDir(dir);
  const fromHelper = helperMaster(dir, fileFallback, env, helper);
  if (fromHelper) return fromHelper;
  if (platform() === "win32" && !fileFallback) {
    throw new Error("Windows vault keys stay in Vault.ps1 (DPAPI).");
  }
  if (!fileFallback && platform() === "linux") {
    const found = secretToolLookup();
    if (found.master) return { backend: "secret-service", master: found.master };
    if (found.available) return secretToolCreate(dir);
    throw new Error("Secret Service is unavailable. Set YUME_VAULT_FILE_FALLBACK=1 only for headless or CI sessions.");
  }
  if (fileFallback) warnFileFallback();
  return fileMaster(dir);
}

export function currentUser() {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER || process.env.USERNAME || "";
  }
}

export function isRoot() {
  return typeof process.getuid === "function" && process.getuid() === 0;
}

export function helperOverrideAllowed(env = process.env) {
  return inTest(env);
}
