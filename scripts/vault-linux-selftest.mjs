import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const temps = [];

async function run(args, env) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });
  return { child, get out() { return out; }, get err() { return err; } };
}

function temp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

try {
  const self = await run([join(root, "gateway", "vault.mjs"), "--self-test"], { YUME_VAULT_FILE_FALLBACK: "1" });
  const [code] = await once(self.child, "exit");
  if (code !== 0) {
    console.error(self.err || self.out);
    process.exit(code ?? 1);
  }
  if (!/Secret store, rights, proxy, grant and revocation OK/.test(self.out) || self.out.includes("sk-") || self.err.includes("sk-")) {
    console.error(self.out, self.err);
    process.exit(1);
  }

  const capture = join(tmpdir(), `yume-vault-argv-${randomBytes(4).toString("hex")}`);
  const opener = join(tmpdir(), `yume-vault-opener-${randomBytes(4).toString("hex")}.sh`);
  writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$@" > '${capture}'\n`, { mode: 0o755 });
  chmodSync(opener, 0o755);
  temps.push(capture, opener);
  const dataHome = temp("yume-vault-xdg-");
  const install = temp("yume-vault-install-");
  chmodSync(install, 0o700);
  for (const name of ["vault.mjs", "proxy-pipe.mjs", "store.mjs", "main.mjs", "service.mjs", "vault.html"]) {
    const dest = join(install, name);
    copyFileSync(join(root, "gateway", name), dest);
    chmodSync(dest, 0o600);
  }
  const live = await run([join(install, "vault.mjs"), "--allow-same-user"], {
    DISPLAY: process.env.DISPLAY || ":99",
    XDG_DATA_HOME: dataHome,
    YUME_VAULT_FILE_FALLBACK: "1",
    YUME_VAULT_BROWSER: opener,
    YUME_VAULT_TEST: "1",
  });
  const started = Date.now();
  while (!live.out.includes("Yume vault listening") && live.child.exitCode === null && Date.now() - started < 8000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  let argv = "";
  try {
    argv = readFileSync(capture, "utf8");
  } catch {
    argv = "";
  }
  const bootFile = argv.trim();
  const bootHtml = bootFile ? readFileSync(bootFile, "utf8") : "";
  const nonce = /name="nonce" value="([0-9a-f]+)"/.exec(bootHtml)?.[1];
  const action = /action="(http:\/\/127\.0\.0\.1:\d+\/bootstrap)"/.exec(bootHtml)?.[1];
  if (!nonce || !action) {
    console.error(live.out, live.err, argv);
    process.exit(1);
  }
  const boot = await fetch(action, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" },
    body: "nonce=" + nonce,
  });
  const page = await boot.text();
  const token = /window\.__YUME_VAULT_TOKEN = "([0-9a-f]+)"/.exec(page)?.[1];
  const origin = new URL(action).origin;
  const api = async (payload) => {
    const response = await fetch(origin + "/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        "x-yume-vault-token": token,
      },
      body: JSON.stringify(payload),
    });
    return response.json();
  };
  const listed = await api({ action: "/list" });
  const expires = Date.now() + 10 * 60 * 1000;
  const granted = await api({
    action: "/grant",
    code: `thr_demo.${expires}.` + "a".repeat(43),
    key: "sk-" + "b".repeat(32),
    cents: 100,
  });
  const revoked = granted.grants?.[0] ? await api({ action: "/revoke", id: granted.grants[0].id }) : { ok: false };
  if (live.child.exitCode === null) live.child.kill("SIGTERM");
  if (live.child.exitCode === null) await once(live.child, "exit");
  if (
    !/Yume vault listening on 127\.0\.0\.1/.test(live.out) ||
    /token=/.test(live.out + live.err + argv) ||
    /[0-9a-f]{32}/.test(argv) ||
    !/vault-open\.html/.test(argv) ||
    !boot.ok ||
    !token ||
    !listed.ok ||
    !granted.ok ||
    granted.grants?.length !== 1 ||
    !revoked.ok ||
    revoked.grants?.length !== 0
  ) {
    console.error("bootstrap exchange failed");
    process.exit(1);
  }
  const badParent = temp("yume-vault-helper-parent-");
  chmodSync(badParent, 0o770);
  const badHelper = join(badParent, "yume-vault-key");
  writeFileSync(badHelper, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  chmodSync(badHelper, 0o700);
  const rejected = await run([join(install, "vault.mjs"), "--allow-same-user"], {
    DISPLAY: process.env.DISPLAY || ":99",
    XDG_DATA_HOME: temp("yume-vault-xdg-"),
    YUME_VAULT_FILE_FALLBACK: "1",
    YUME_VAULT_TEST: "1",
    YUME_VAULT_KEY_HELPER: badHelper,
  });
  const [rejectedCode] = await once(rejected.child, "exit");
  if (rejectedCode === 0 || !/writable by group or others/.test(rejected.err)) {
    console.error(rejected.out, rejected.err);
    process.exit(1);
  }
  process.stdout.write(self.out);
  console.log("Admin token stayed out of logs and opener arguments");
  console.log("Bootstrap form exchange, list, grant and revoke OK");
  console.log("Group-writable helper parent directory rejected");
} finally {
  for (const path of temps) rmSync(path, { recursive: true, force: true });
}
