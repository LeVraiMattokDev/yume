#!/usr/bin/env node
// Linux (and other non-Windows) vault. Windows keeps Vault.ps1 and DPAPI.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ProxyPipe } from "./proxy-pipe.mjs";
import { currentUser, helperPath, isRoot, loadOrCreateMaster, lockVaultDir, vaultDir, wantsFileFallback } from "./store.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const args = new Set(argv);
const selfTest = args.has("--self-test");
const previewIdx = argv.indexOf("--preview");
const previewPath = previewIdx >= 0 ? argv[previewIdx + 1] : null;
const agentIdx = argv.indexOf("--agent-user");
const agentUser = agentIdx >= 0 ? argv[agentIdx + 1] : process.env.YUME_AGENT_USER;
const allowSameUser = args.has("--allow-same-user");

if (process.platform !== "win32") process.umask(0o077);

if (process.platform === "win32" && !selfTest) {
  console.error("On Windows, start the vault with Vault.ps1.");
  process.exit(1);
}

function uidOf(name) {
  const run = (bin) => execFileSync(bin, ["-u", "--", name], { encoding: "utf8", timeout: 3000 }).trim();
  let uid;
  try {
    uid = run("/usr/bin/id");
  } catch {
    try {
      uid = run("/bin/id");
    } catch {
      throw new Error("Unknown agent account: " + name);
    }
  }
  if (!/^\d+$/.test(uid)) throw new Error("Unknown agent account: " + name);
  return Number(uid);
}

function lstatOptional(path) {
  try {
    return lstatSync(path);
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

function assertSafePath(path, agentUid, label, { optional = false, allowSticky = false } = {}) {
  const st = lstatOptional(path);
  if (!st) {
    if (optional) return;
    throw new Error(label + " is missing.");
  }
  if (st.isSymbolicLink()) {
    throw new Error(label + " must not be a symbolic link.");
  }
  if (agentUid !== undefined && st.uid === agentUid) {
    throw new Error(label + " is owned by the agent account.");
  }
  const writable = (st.mode & 0o022) !== 0;
  const sticky = (st.mode & 0o1000) !== 0;
  if (writable && !(allowSticky && sticky)) {
    throw new Error(label + " is writable by group or others.");
  }
}

function walkParents(start, agentUid, label, allowSticky) {
  let current = resolve(start);
  while (true) {
    assertSafePath(current, agentUid, label + " parent " + current, { allowSticky });
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function insecureDevAllowed() {
  return process.env.YUME_VAULT_INSECURE_DEV === "1" || process.env.YUME_VAULT_TEST === "1";
}

if (!selfTest) {
  if (isRoot()) {
    console.error("Open the vault as a standard account, without elevation.");
    process.exit(1);
  }
  if (!agentUser && !allowSameUser) {
    console.error("Indicate the agent account with --agent-user.");
    process.exit(1);
  }
  if (agentUser) {
    let agentUid;
    try {
      agentUid = uidOf(agentUser);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    if (agentUid === process.getuid() && !allowSameUser) {
      console.error("The vault and the agents must use distinct accounts.");
      process.exit(1);
    }
  }
  if (allowSameUser) {
    if (!insecureDevAllowed()) {
      console.error("--allow-same-user is only for insecure development or tests. Set YUME_VAULT_INSECURE_DEV=1 to use it.");
      process.exit(1);
    }
    console.error("WARNING: --allow-same-user disables account isolation. Do not use this on a shared machine.");
  }
}

const dir = vaultDir({ test: selfTest });
lockVaultDir(dir);
let validatedHelper;
if (!selfTest) {
  try {
    const agentUid = agentUser ? uidOf(agentUser) : undefined;
    const allowSticky = process.env.YUME_VAULT_TEST === "1";
    if (process.argv[1]) {
      assertSafePath(process.argv[1], agentUid, "The vault script path");
      walkParents(dirname(resolve(process.argv[1])), agentUid, "The vault script", allowSticky);
    }
    assertSafePath(dir, agentUid, "The vault directory");
    walkParents(dir, agentUid, "The vault directory", allowSticky);
    assertSafePath(here, agentUid, "The vault program directory");
    walkParents(here, agentUid, "The vault program directory", allowSticky);
    for (const name of ["vault.mjs", "main.mjs", "service.mjs", "store.mjs", "vault.html", "proxy-pipe.mjs", "yume-vault-key"]) {
      assertSafePath(join(here, name), agentUid, name, { optional: name === "yume-vault-key" });
    }
    validatedHelper = helperPath();
    if (validatedHelper) {
      assertSafePath(validatedHelper, agentUid, "yume-vault-key");
      walkParents(dirname(resolve(validatedHelper)), agentUid, "yume-vault-key", allowSticky);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

function startProxy() {
  const child = spawn(process.execPath, [join(here, "main.mjs")], {
    cwd: dir,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: process.env.LANG || "C.UTF-8",
    },
  });
  child.stderr.on("data", () => {
    // Never echo proxy errors: they might mention request material.
  });
  return child;
}

async function boot() {
  const { master, backend } = loadOrCreateMaster({
    dir,
    fileFallback: wantsFileFallback({ selfTest, env: process.env }),
    helper: selfTest ? undefined : validatedHelper ?? null,
  });
  const child = startProxy();
  const pipe = new ProxyPipe(child);
  child.stdin.write(master.toString("base64") + "\n");
  master.fill(0);
  const first = await pipe.readLine();
  if (first !== '{"ok":true}') throw new Error("Proxy unavailable. Check Node.js and port 8787.");
  lockVaultDir(dir);
  return { child, pipe, backend };
}

async function manage(pipe, payload) {
  const result = await pipe.ask(payload);
  if (!result.ok) throw new Error("denied");
  return result.grants;
}

function securityHeaders(extra = {}) {
  return {
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
    ...extra,
  };
}

function authenticatedHtml(token) {
  const html = readFileSync(join(here, "vault.html"), "utf8");
  return html.replace("/*YUME_VAULT_TOKEN*/", `window.__YUME_VAULT_TOKEN = ${JSON.stringify(token)};`);
}

function serveUi(pipe, token, nonce, boot) {
  let nonceOpen = true;
  let liveToken = token;
  const server = createServer(async (req, res) => {
    const port = req.socket.localPort;
    const expectedHost = "127.0.0.1:" + port;
    const expectedOrigin = "http://" + expectedHost;
    const host = req.headers.host || "";
    const origin = req.headers.origin;
    const deny = (code = 403) => {
      res.writeHead(code, securityHeaders({ "content-type": "application/json" })).end('{"ok":false}');
    };
    if (host !== expectedHost) return deny();

    if (req.method === "POST" && req.url === "/bootstrap") {
      // Top-level form POST from the 0600 file may send Origin: null. No CORS headers.
      if (origin && origin !== "null" && origin !== expectedOrigin) return deny();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return deny();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const posted = new URLSearchParams(body).get("nonce");
      if (!nonceOpen || posted !== nonce) return deny();
      nonceOpen = false;
      if (boot?.file) {
        try {
          rmSync(boot.file, { force: true });
        } catch {
          // The bootstrap file is single-use even if unlink fails.
        }
        boot.file = null;
      }
      res.writeHead(200, securityHeaders({ "content-type": "text/html; charset=utf-8" }));
      res.end(authenticatedHtml(liveToken));
      return;
    }

    if (origin !== expectedOrigin) return deny();

    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, securityHeaders({ "content-type": "text/html; charset=utf-8" }));
      res.end("<!DOCTYPE html><html lang=\"en\"><body><p>Open the vault bootstrap file.</p></body></html>");
      return;
    }

    if (req.method === "POST" && req.url === "/api") {
      const header = req.headers["x-yume-vault-token"];
      if (!liveToken || header !== liveToken) return deny();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return deny();
        chunks.push(chunk);
      }
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const grants = await manage(pipe, payload);
        res.writeHead(200, securityHeaders({ "content-type": "application/json" }));
        res.end(JSON.stringify({ ok: true, grants }));
      } catch {
        if (pipe.closed) {
          res.writeHead(503, securityHeaders({ "content-type": "application/json" }));
          res.end(JSON.stringify({
            ok: false,
            error: "The vault proxy stopped responding. Restart the vault and verify your grants before continuing.",
          }));
          return;
        }
        deny();
      }
      return;
    }
    deny(404);
  });
  server.expire = () => {
    liveToken = "";
    nonceOpen = false;
  };
  return server;
}

function writeBootstrap(port, nonce) {
  const file = join(dir, "vault-open.html");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Yume vault</title></head><body>
<p>Opening the local vault.</p>
<form method="POST" action="http://127.0.0.1:${port}/bootstrap">
<input type="hidden" name="nonce" value="${nonce}">
<button type="submit">Open the vault</button>
</form>
<script>document.forms[0].submit();</script>
</body></html>
`;
  writeFileSync(file, html, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows
  }
  return file;
}

function stopProxy(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.stdin.end();
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 2000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function modeOf(path) {
  return statSync(path).mode & 0o777;
}

async function runSelfTest(pipe) {
  const expires = Date.now() + 10 * 60 * 1000;
  const code = `thr_demo.${expires}.` + "a".repeat(43);
  const grants = await manage(pipe, { action: "/grant", code, key: "sk-" + "b".repeat(32), cents: 100 });
  if (grants.length !== 1) throw new Error("Grant creation failed.");
  const [listed, denied] = await Promise.all([
    manage(pipe, { action: "/list" }),
    pipe.ask({ action: "/grant", code: "bad", key: "nope", cents: 1 }).then((result) => result.ok),
  ]);
  if (listed.length !== 1 || denied) throw new Error("Overlapping admin requests mixed replies.");
  const after = await manage(pipe, { action: "/revoke", id: grants[0].id });
  if (after.length !== 0) throw new Error("Revocation failed.");
  lockVaultDir(dir);
  if (process.platform !== "win32") {
    if (modeOf(dir) !== 0o700) throw new Error("Vault directory is too open.");
    for (const name of ["master.key", "grants.sqlite"]) {
      const path = join(dir, name);
      if (existsSync(path) && (modeOf(path) & 0o077) !== 0) throw new Error("Vault file is too open: " + name);
    }
  }
  console.log("Secret store, rights, proxy, grant and revocation OK");
}

const { child, pipe, backend } = await boot();

if (selfTest) {
  try {
    if (previewPath) {
      const token = randomBytes(32).toString("hex");
      const nonce = randomBytes(32).toString("hex");
      const server = serveUi(pipe, token, nonce);
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      server.close();
    }
    await runSelfTest(pipe);
    if (backend === "file") {
      // Headless fallback is expected in CI when YUME_VAULT_FILE_FALLBACK=1.
    }
  } finally {
    await stopProxy(child);
    rmSync(dir, { recursive: true, force: true });
  }
} else {
  const token = randomBytes(32).toString("hex");
  const nonce = randomBytes(32).toString("hex");
  const boot = { file: null };
  const server = serveUi(pipe, token, nonce, boot);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const bootFile = writeBootstrap(port, nonce);
  boot.file = bootFile;
  console.log("Yume vault listening on 127.0.0.1.");
  const opener = process.env.YUME_VAULT_BROWSER || (process.platform === "darwin" ? "open" : "xdg-open");
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    const opened = spawn(opener, [bootFile], { stdio: "ignore", detached: true });
    opened.on("error", () => {
      console.log("Open this bootstrap file in the vault account browser: " + bootFile);
    });
    opened.unref();
  } else {
    console.log("Open this bootstrap file in the vault account browser: " + bootFile);
  }
  const shutdown = async () => {
    server.expire();
    server.close();
    await stopProxy(child);
    try {
      rmSync(bootFile, { force: true });
    } catch {
      // The next start replaces the file.
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

