import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(process.execPath, [join(root, "gateway", "vault.mjs"), "--self-test"], {
  env: { ...process.env, YUME_VAULT_FILE_FALLBACK: "1" },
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
const [code] = await once(child, "exit");
if (code !== 0) {
  console.error(err || out);
  process.exit(code ?? 1);
}
if (!/Secret store, rights, proxy, grant and revocation OK/.test(out) || out.includes("sk-") || err.includes("sk-")) {
  console.error(out, err);
  process.exit(1);
}
process.stdout.write(out);
