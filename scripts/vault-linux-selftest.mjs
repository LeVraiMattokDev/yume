import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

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
const live = await run([join(root, "gateway", "vault.mjs")], {
  DISPLAY: process.env.DISPLAY || ":99",
  XDG_DATA_HOME: mkdtempSync(join(tmpdir(), "yume-vault-xdg-")),
  YUME_VAULT_FILE_FALLBACK: "1",
  YUME_VAULT_BROWSER: opener,
  YUME_VAULT_TEST: "1",
});
const started = Date.now();
while (!live.out.includes("Yume vault listening") && live.child.exitCode === null && Date.now() - started < 8000) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
await new Promise((resolve) => setTimeout(resolve, 200));
if (live.child.exitCode === null) live.child.kill("SIGTERM");
if (live.child.exitCode === null) await once(live.child, "exit");
let argv = "";
try {
  argv = readFileSync(capture, "utf8");
} catch {
  argv = "";
}
if (
  !/Yume vault listening on 127\.0\.0\.1/.test(live.out) ||
  /token=/.test(live.out + live.err + argv) ||
  /[0-9a-f]{32}/.test(argv) ||
  !/vault-open\.html/.test(argv)
) {
  console.error(live.out, live.err, argv);
  process.exit(1);
}
process.stdout.write(self.out);
console.log("Admin token stayed out of logs and opener arguments");
