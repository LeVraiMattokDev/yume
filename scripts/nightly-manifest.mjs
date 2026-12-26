import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const dir = resolve("apps/desktop/src-tauri/target/release/bundle/nsis");
const { version } = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
const installers = readdirSync(dir).filter((name) => name.endsWith("-setup.exe"));
if (installers.length !== 1 || !/^\d+\.\d+\.\d+-nightly\.g[0-9a-f]{12}$/.test(version)) {
  throw new Error("Expected one Nightly installer and a commit version");
}
const installer = resolve(dir, installers[0]);
const signature = readFileSync(installer + ".sig", "utf8").trim();
if (!signature) throw new Error("Missing Nightly signature");
const name = "Yume-" + version + "-x64-setup.exe";
renameSync(installer, resolve(dir, name));
const url = "https://github.com/" + process.env.GITHUB_REPOSITORY + "/releases/download/nightly/" + name;
const manifest = { version, platforms: { "windows-x86_64": { url, signature } } };
writeFileSync(resolve(dir, "latest.json"), JSON.stringify(manifest, null, 2));
