import { readFileSync } from "node:fs";
import { gateway } from "./service.mjs";

process.umask(0o077);
const credential = (name) => readFileSync(process.env.CREDENTIALS_DIRECTORY + "/" + name, "utf8").trim();
const service = gateway({
  path: "./grants.sqlite", master: Buffer.from(credential("master"), "base64url"), admin: credential("admin"),
});
service.api.listen(8787, "127.0.0.1");
service.control.listen(8788, "127.0.0.1");
