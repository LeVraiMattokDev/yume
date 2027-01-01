#!/usr/bin/env node
// Linux (and other non-Windows) vault. Windows keeps Vault.ps1 and DPAPI.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, createReadStream, existsSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { currentUser, isRoot, loadOrCreateMaster, lockVaultDir, vaultDir } from "./store.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const selfTest = args.has("--self-test");
const previewIdx = process.argv.indexOf("--preview");
const previewPath = previewIdx >= 0 ? process.argv[previewIdx + 1] : null;
const agentIdx = process.argv.indexOf("--agent-user");
const agentUser = agentIdx >= 0 ? process.argv[agentIdx + 1] : process.env.YUME_AGENT_USER;

if (process.platform !== "win32") process.umask(0o077);

if (process.platform === "win32" && !selfTest) {
  console.error("On Windows, start the vault with Vault.ps1.");
  process.exit(1);
}

if (!selfTest) {
  if (isRoot()) {
    console.error("Open the vault as a standard account, without elevation.");
    process.exit(1);
  }
  if (agentUser && agentUser === currentUser()) {
    console.error("The vault and the agents must use distinct accounts.");
    process.exit(1);
  }
}

const dir = vaultDir({ test: selfTest });
lockVaultDir(dir);

function nodeBinary() {
  return process.execPath;
}

function startProxy() {
  const child = spawn(nodeBinary(), [join(here, "main.mjs")], {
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

function readLine(child, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let buf = child.stdout.readableLength ? child.stdout.read()?.toString("utf8") ?? "" : "";
    const finish = (err, line) => {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.off("exit", onExit);
      if (err) reject(err);
      else resolve(line);
    };
    const onData = (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        const rest = buf.slice(nl + 1);
        if (rest) child.stdout.unshift(Buffer.from(rest));
        finish(null, buf.slice(0, nl));
      }
    };
    const onExit = () => finish(new Error("Proxy unavailable. Check Node.js and port 8787."));
    const timer = setTimeout(() => finish(new Error("Proxy unavailable. Check Node.js and port 8787.")), timeoutMs);
    const nl = buf.indexOf("\n");
    if (nl >= 0) {
      finish(null, buf.slice(0, nl));
      return;
    }
    child.stdout.on("data", onData);
    child.once("exit", onExit);
  });
}

function ask(child, payload) {
  const pending = readLine(child);
  child.stdin.write(JSON.stringify(payload) + "\n");
  return pending.then((line) => JSON.parse(line));
}

async function boot() {
  const { master, backend } = loadOrCreateMaster({
    dir,
    fileFallback: selfTest || process.env.YUME_VAULT_FILE_FALLBACK === "1" || !process.env.DBUS_SESSION_BUS_ADDRESS,
  });
  const child = startProxy();
  child.stdin.write(master.toString("base64") + "\n");
  master.fill(0);
  const first = await readLine(child);
  if (first !== '{"ok":true}') throw new Error("Proxy unavailable. Check Node.js and port 8787.");
  lockVaultDir(dir);
  return { child, backend };
}

async function manage(child, payload) {
  const result = await ask(child, payload);
  if (!result.ok) throw new Error("denied");
  return result.grants;
}

function cookieToken(req) {
  const raw = req.headers.cookie || "";
  const match = /(?:^|;\s*)yume_vault=([0-9a-f]{32})(?:;|$)/.exec(raw);
  return match ? match[1] : "";
}

function serveUi(child, token, nonce) {
  const html = join(here, "vault.html");
  let nonceOpen = true;
  return createServer(async (req, res) => {
    const host = req.headers.host || "";
    const origin = req.headers.origin;
    if (!host.startsWith("127.0.0.1:")) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === "POST" && req.url === "/bootstrap") {
      // The 0600 bootstrap page is opened as file://, so Origin is null.
      if (origin && origin !== "null" && origin !== "http://" + host) {
        res.writeHead(403).end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) {
          res.writeHead(403).end();
          return;
        }
        chunks.push(chunk);
      }
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!nonceOpen || payload.nonce !== nonce) throw new Error("denied");
        nonceOpen = false;
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "set-cookie": `yume_vault=${token}; HttpOnly; SameSite=Strict; Path=/`,
        });
        res.end('{"ok":true}');
      } catch {
        res.writeHead(403, { "content-type": "application/json" }).end('{"ok":false}');
      }
      return;
    }
    if (origin && origin !== "http://" + host) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === "GET" && (req.url === "/" || req.url?.startsWith("/?"))) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      createReadStream(html).pipe(res);
      return;
    }
    if (req.method === "POST" && req.url === "/api") {
      if (cookieToken(req) !== token) {
        res.writeHead(403, { "content-type": "application/json" }).end('{"ok":false}');
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) {
          res.writeHead(403).end();
          return;
        }
        chunks.push(chunk);
      }
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const grants = await manage(child, payload);
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ ok: true, grants }));
      } catch {
        res.writeHead(403, { "content-type": "application/json" }).end('{"ok":false}');
      }
      return;
    }
    res.writeHead(404).end();
  });
}

function writeBootstrap(port, nonce) {
  const file = join(dir, "vault-open.html");
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Yume vault</title></head><body>
<p>Opening the local vault.</p>
<script>
fetch("http://127.0.0.1:${port}/bootstrap", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ nonce: ${JSON.stringify(nonce)} }),
}).then((response) => {
  if (!response.ok) throw new Error("denied");
  location.replace("http://127.0.0.1:${port}/");
}).catch(() => { document.body.textContent = "Could not open the vault."; });
</script>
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

async function runSelfTest(child) {
  const expires = Date.now() + 10 * 60 * 1000;
  const code = `thr_demo.${expires}.` + "a".repeat(43);
  const grants = await manage(child, { action: "/grant", code, key: "sk-" + "b".repeat(32), cents: 100 });
  if (grants.length !== 1) throw new Error("Grant creation failed.");
  const after = await manage(child, { action: "/revoke", id: grants[0].id });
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

const { child, backend } = await boot();

if (selfTest) {
  try {
    if (previewPath) {
      const token = randomBytes(16).toString("hex");
      const nonce = randomBytes(16).toString("hex");
      const server = serveUi(child, token, nonce);
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address();
      const bootFile = writeBootstrap(port, nonce);
      const chrome = process.env.CHROMIUM_PATH || "chromium";
      const shot = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--screenshot=${previewPath}`, "--window-size=520,720", pathToFileURL(bootFile).href], {
        stdio: "ignore",
      });
      await Promise.race([
        new Promise((resolve) => shot.on("exit", resolve)),
        new Promise((_, reject) => setTimeout(() => {
          shot.kill("SIGKILL");
          reject(new Error("Vault preview timed out."));
        }, 15000)),
      ]);
      server.close();
    }
    await runSelfTest(child);
    if (backend === "file") {
      // Headless fallback is expected in CI.
    }
  } finally {
    await stopProxy(child);
    rmSync(dir, { recursive: true, force: true });
  }
} else {
  const token = randomBytes(16).toString("hex");
  const nonce = randomBytes(16).toString("hex");
  const server = serveUi(child, token, nonce);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const bootFile = writeBootstrap(port, nonce);
  console.log("Yume vault listening on 127.0.0.1.");
  const opener = process.env.YUME_VAULT_BROWSER || (process.platform === "darwin" ? "open" : "xdg-open");
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    spawn(opener, [bootFile], { stdio: "ignore", detached: true }).unref();
  }
  const shutdown = async () => {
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
