import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fixLatestJson } from "./fix-latest-json.mjs";

export function stableManifest(dir, version, repository, tag = "v" + version) {
  const assets = readdirSync(dir).map((name) => ({ name }));
  const platforms = {};
  for (const [target, bundle, suffix] of [
    ["windows-x86_64", "nsis", "-setup.exe"],
    ["linux-x86_64", "appimage", ".AppImage"],
  ]) {
    const files = assets.filter(({ name }) => name.endsWith(suffix));
    if (files.length !== 1) throw new Error(`Expected one ${bundle} installer`);
    const { name } = files[0];
    if (!name.includes(`_${version}_`)) throw new Error(`Unexpected version in ${name}`);
    const signature = readFileSync(join(dir, name + ".sig"), "utf8").trim();
    platforms[target] = platforms[target + "-" + bundle] = { url: name, signature };
  }
  return fixLatestJson({ version, platforms }, { repository, tag, assets });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
  const { GITHUB_REPOSITORY, GITHUB_REF_TYPE, GITHUB_REF_NAME } = process.env;
  const tag = GITHUB_REF_TYPE === "tag" ? GITHUB_REF_NAME : undefined;
  const manifest = stableManifest(process.argv[2], version, GITHUB_REPOSITORY, tag);
  console.log(JSON.stringify({ ...manifest, pub_date: new Date().toISOString() }, null, 2));
}
