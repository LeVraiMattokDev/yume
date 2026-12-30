import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const root = "/etc/yume-gateway";
mkdirSync(root, { mode: 0o700, recursive: true });
for (const name of ["master", "admin"]) {
  writeFileSync(root + "/" + name, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
}
