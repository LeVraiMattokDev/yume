import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

function helperPath() {
  if (process.env.YUME_VAULT_KEY_HELPER) return process.env.YUME_VAULT_KEY_HELPER;
  const names = platform() === "win32" ? ["yume-vault-key.exe"] : ["yume-vault-key"];
  const roots = [
    here,
    join(here, "..", "apps", "desktop", "src-tauri", "target", "debug"),
    join(here, "..", "apps", "desktop", "src-tauri", "target", "release"),
  ];
  for (const root of roots) {
    for (const name of names) {
      const path = join(root, name);
      if (existsSync(path)) return path;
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

function fileMaster(dir) {
  const path = join(dir, "master.key");
  if (existsSync(path)) return { backend: "file", master: readKeyFile(path) };
  const master = randomBytes(32);
  writeKeyFile(path, master);
  return { backend: "file", master };
}

function helperMaster(dir, fileFallback) {
  const helper = helperPath();
  if (!helper) return null;
  const args = ["--dir", dir];
  if (fileFallback) args.push("--file-fallback");
  const result = spawnSync(helper, args, { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) return null;
  const line = (result.stdout || "").trim();
  if (!line) return null;
  const master = Buffer.from(line, "base64");
  if (master.length !== 32) return null;
  return { backend: fileFallback ? "file" : platform() === "linux" ? "secret-service" : "dpapi", master };
}

function secretToolMaster() {
  if (platform() !== "linux") return null;
  const lookup = spawnSync("secret-tool", ["lookup", "service", "ch.mattok.yume.vault", "account", "master"], {
    encoding: "utf8",
    timeout: 8000,
  });
  if (lookup.status === 0 && lookup.stdout) {
    const master = Buffer.from(lookup.stdout.trim(), "hex");
    if (master.length === 32) return { backend: "secret-service", master };
  }
  if (lookup.error || lookup.status === null) return null;
  const master = randomBytes(32);
  const stored = spawnSync(
    "secret-tool",
    ["store", "--label=Yume vault master", "service", "ch.mattok.yume.vault", "account", "master"],
    { encoding: "utf8", input: master.toString("hex"), timeout: 8000 },
  );
  if (stored.status !== 0) return null;
  return { backend: "secret-service", master };
}

/**
 * Load or create the 32-byte master key. Never logs the key.
 * Linux prefers Secret Service, then a 0600 file when the session has no keyring.
 */
export function loadOrCreateMaster({ dir, fileFallback = false } = {}) {
  lockVaultDir(dir);
  const fromHelper = helperMaster(dir, fileFallback);
  if (fromHelper) return fromHelper;
  if (!fileFallback && platform() === "linux") {
    const fromSecret = secretToolMaster();
    if (fromSecret) return fromSecret;
  }
  if (platform() === "win32" && !fileFallback) {
    throw new Error("Windows vault keys stay in Vault.ps1 (DPAPI).");
  }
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
