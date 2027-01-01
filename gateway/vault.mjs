#!/usr/bin/env node
// Linux (and other non-Windows) vault. Windows keeps Vault.ps1 and DPAPI.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { currentUser, isRoot, loadOrCreateMaster, lockVaultDir, vaultDir, wantsFileFallback } from "./store.mjs";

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
  const passwd = readFileSync("/etc/passwd", "utf8");
  for (const line of passwd.split("\n")) {
    const [user, , uid] = line.split(":");
    if (user === name) return Number(uid);
  }
  throw new Error("Unknown agent account: " + name);
}

function assertNotAgentWritable(path, agentUid) {
  const st = statSync(path);
  if (agentUid !== undefined && st.uid === agentUid) {
    throw new Error("The vault directory is owned by the agent account.");
  }
  if ((st.mode & 0o022) !== 0) {
    throw new Error("The vault directory is writable by group or others.");
  }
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
    console.error("Warning: --allow-same-user disables account isolation.");
  }
}

const dir = vaultDir({ test: selfTest });
lockVaultDir(dir);
if (!selfTest) {
  try {
    const agentUid = agentUser ? uidOf(agentUser) : undefined;
    assertNotAgentWritable(dir, agentUid);
    const install = statSync(here);
    if (agentUid !== undefined && install.uid === agentUid) {
      throw new Error("The vault program directory is owned by the agent account.");
    }
    if ((install.mode & 0o002) !== 0) {
      throw new Error("The vault program directory is writable by others.");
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

/** One stdout reader and a FIFO so overlapping admin calls cannot swap replies. */
class ProxyPipe {
  constructor(child) {
    this.child = child;
    this.buf = "";
    this.waiters = [];
    this.queue = Promise.resolve();
    this.closed = false;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#onData(chunk));
    child.on("exit", () => this.#failAll(new Error("Proxy unavailable. Check Node.js and port 8787.")));
  }

  #onData(chunk) {
    this.buf += chunk;
    while (this.waiters.length) {
      const nl = this.buf.indexOf("\n");
      if (nl < 0) return;
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      const waiter = this.waiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(line);
    }
  }

  #failAll(err) {
    this.closed = true;
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.waiters = [];
  }

  readLine(timeoutMs = 8000) {
    if (this.closed) return Promise.reject(new Error("Proxy unavailable. Check Node.js and port 8787."));
    const nl = this.buf.indexOf("\n");
    if (nl >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      return Promise.resolve(line);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter);
          reject(new Error("Proxy unavailable. Check Node.js and port 8787."));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  ask(payload) {
    const run = async () => {
      if (this.closed) throw new Error("Proxy unavailable. Check Node.js and port 8787.");
      const pending = this.readLine();
      this.child.stdin.write(JSON.stringify(payload) + "\n");
      return JSON.parse(await pending);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }
}

async function boot() {
  const { master, backend } = loadOrCreateMaster({
    dir,
    fileFallback: wantsFileFallback({ selfTest, env: process.env }),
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

function serveUi(pipe, token, nonce) {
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
  const server = serveUi(pipe, token, nonce);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const bootFile = writeBootstrap(port, nonce);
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

