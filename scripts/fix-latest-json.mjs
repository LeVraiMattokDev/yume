#!/usr/bin/env node
/**
 * Points the latest.json of a release at its public download URLs.
 *
 * tauri-action writes latest.json while the release is still a draft, so each platform URL is
 * the API address of an asset (https://api.github.com/repos/OWNER/REPO/releases/assets/123),
 * or a draft link (.../releases/download/untagged-abc/...). Installed apps can download
 * neither. Once the release is published, its files are served at
 * https://github.com/OWNER/REPO/releases/download/vX.Y.Z/<asset name>: that is what this writes.
 *
 *   node scripts/fix-latest-json.mjs <latest.json> <assets.json> <OWNER/REPO> <vX.Y.Z>
 *
 * assets.json: the output of `gh release view <tag> --json assets` (or the assets array alone,
 * as `gh api repos/OWNER/REPO/releases/ID/assets` returns it). Prints the fixed latest.json on
 * stdout and fails, without output, when a URL cannot be matched to a file of the release.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * @param {{ version?: string; platforms?: Record<string, { url?: string; signature?: string }> }} latest
 * @param {{ repository: string; tag: string; assets: Array<{ name: string; url?: string; apiUrl?: string; browser_download_url?: string }> }} release
 */
export function fixLatestJson(latest, { repository, tag, assets }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error(`Invalid repository "${repository}", expected OWNER/REPO`);
  if (!/^v\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(tag)) throw new Error(`Invalid tag "${tag}", expected vX.Y.Z`);
  const version = String(latest?.version ?? "").replace(/^v/, "");
  if (`v${version}` !== tag) throw new Error(`latest.json is for version "${latest?.version}", the release is ${tag}`);
  const platforms = Object.entries(latest.platforms ?? {});
  if (platforms.length === 0) throw new Error("latest.json lists no platforms");

  const fixed = structuredClone(latest);
  for (const [target, entry] of platforms) {
    if (!entry?.signature) throw new Error(`${target}: no signature`);
    const name = assetFor(target, entry, assets);
    fixed.platforms[target] = { ...entry, url: `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}` };
  }
  return fixed;
}

/** The release file a platform entry points to. */
function assetFor(target, entry, assets) {
  const url = String(entry.url ?? "");
  const signed = signedFile(entry.signature);
  // Windows updates install with the NSIS setup (updaterJsonPreferNsis), never the .sig next to it.
  if (target.startsWith("windows") && !target.endsWith("-msi")) {
    const installers = assets.filter((a) => /-setup\.exe$/i.test(a.name));
    const nsis = installers.find((a) => a.name === signed) ?? (installers.length === 1 ? installers[0] : undefined);
    if (!nsis) {
      const names = installers.map((a) => a.name).join(", ") || "none";
      throw new Error(`${target}: cannot tell the NSIS installer (signed file: ${signed ?? "unknown"}, setup files: ${names})`);
    }
    return nsis.name;
  }
  const byUrl = assets.find((a) => url !== "" && (a.apiUrl === url || a.url === url || a.browser_download_url === url));
  if (byUrl) return byUrl.name;
  const last = decodeURIComponent(url.split(/[?#]/)[0].split("/").pop() ?? "");
  const byName = assets.find((a) => a.name === last) ?? assets.find((a) => a.name === signed);
  if (byName) return byName.name;
  throw new Error(`${target}: ${url || "(no url)"} matches no file of the release`);
}

/** File name in the minisign trusted comment ("timestamp:...\tfile:NAME\tversion:..."), if any. */
export function signedFile(signature) {
  if (!signature) return undefined;
  let text;
  try {
    text = Buffer.from(signature, "base64").toString("utf8");
  } catch {
    return undefined;
  }
  return /(?:^|\t)file:([^\t\r\n]+)/m.exec(text)?.[1]?.trim();
}

function main(argv) {
  const [latestPath, assetsPath, repository, tag] = argv;
  if (!latestPath || !assetsPath || !repository || !tag) {
    console.error("Usage: node scripts/fix-latest-json.mjs <latest.json> <assets.json> <OWNER/REPO> <vX.Y.Z>");
    return 2;
  }
  try {
    const latest = JSON.parse(readFileSync(latestPath, "utf8"));
    const raw = JSON.parse(readFileSync(assetsPath, "utf8"));
    const assets = Array.isArray(raw) ? raw : raw.assets;
    if (!Array.isArray(assets)) throw new Error(`${assetsPath}: no assets list`);
    process.stdout.write(`${JSON.stringify(fixLatestJson(latest, { repository, tag, assets }), null, 2)}\n`);
    return 0;
  } catch (err) {
    console.error(`fix-latest-json: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
