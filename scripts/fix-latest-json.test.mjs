import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fixLatestJson, signedFile } from "./fix-latest-json.mjs";

const REPO = "LeVraiMattokDev/yume";
const TAG = "v0.2.3";
const SETUP = "Yume_0.2.3_x64-setup.exe";
const PUBLIC = `https://github.com/${REPO}/releases/download/${TAG}/${SETUP}`;

/** A minisign signature as tauri writes it: base64 of the comments and the signed file name. */
const signature = (file = SETUP) =>
  Buffer.from(`untrusted comment: signature from tauri secret key\nRUQUx8\ntrusted comment: timestamp:1797706811\tfile:${file}\tversion:0.2.3\nvjti==\n`).toString("base64");

/** Assets as `gh release view --json assets` lists them for a draft. */
const ghAssets = [
  { name: "latest.json", apiUrl: `https://api.github.com/repos/${REPO}/releases/assets/9001`, url: `https://github.com/${REPO}/releases/download/untagged-50e5/latest.json` },
  { name: SETUP, apiUrl: `https://api.github.com/repos/${REPO}/releases/assets/9002`, url: `https://github.com/${REPO}/releases/download/untagged-50e5/${SETUP}` },
  { name: `${SETUP}.sig`, apiUrl: `https://api.github.com/repos/${REPO}/releases/assets/9003`, url: `https://github.com/${REPO}/releases/download/untagged-50e5/${SETUP}.sig` },
];

/** latest.json as tauri-action writes it for a draft release (API asset URLs). */
const draftLatest = () => ({
  version: "0.2.3",
  notes: "Download the setup.exe below.",
  pub_date: "2026-12-19T19:00:15.840Z",
  platforms: {
    "windows-x86_64": { signature: signature(), url: `https://api.github.com/repos/${REPO}/releases/assets/9002` },
    "windows-x86_64-nsis": { signature: signature(), url: `https://api.github.com/repos/${REPO}/releases/assets/9002` },
  },
});

describe("fixLatestJson", () => {
  it("turns API asset URLs into public download URLs of the tag", () => {
    const fixed = fixLatestJson(draftLatest(), { repository: REPO, tag: TAG, assets: ghAssets });
    assert.equal(fixed.platforms["windows-x86_64"].url, PUBLIC);
    assert.equal(fixed.platforms["windows-x86_64-nsis"].url, PUBLIC);
    // Everything else is kept as is.
    assert.equal(fixed.version, "0.2.3");
    assert.equal(fixed.pub_date, "2026-12-19T19:00:15.840Z");
    assert.equal(fixed.platforms["windows-x86_64"].signature, signature());
  });

  it("also fixes draft links (untagged-...)", () => {
    const latest = draftLatest();
    latest.platforms["windows-x86_64"].url = ghAssets[1].url;
    const fixed = fixLatestJson(latest, { repository: REPO, tag: TAG, assets: ghAssets });
    assert.equal(fixed.platforms["windows-x86_64"].url, PUBLIC);
  });

  it("accepts the REST assets list (url is the API address there)", () => {
    const rest = ghAssets.map((a, i) => ({ id: 9001 + i, name: a.name, url: a.apiUrl, browser_download_url: a.url }));
    const latest = draftLatest();
    latest.platforms = { "linux-x86_64": { signature: signature(), url: rest[1].url } };
    const fixed = fixLatestJson(latest, { repository: REPO, tag: TAG, assets: rest });
    assert.equal(fixed.platforms["linux-x86_64"].url, PUBLIC);
  });

  it("picks the NSIS setup that was signed, never its .sig", () => {
    const assets = [...ghAssets, { name: "Yume_0.2.3_arm64-setup.exe", apiUrl: "https://api.github.com/x/9", url: "https://github.com/x/9" }];
    const fixed = fixLatestJson(draftLatest(), { repository: REPO, tag: TAG, assets });
    assert.equal(fixed.platforms["windows-x86_64"].url, PUBLIC);
  });

  it("refuses a signature for another installer than the one in the release", () => {
    // Signed for x64, but the release only has the ARM64 setup: never point x64 apps at it.
    const arm = { name: "Yume_0.2.3_arm64-setup.exe", apiUrl: `https://api.github.com/repos/${REPO}/releases/assets/9010` };
    const latest = draftLatest();
    for (const entry of Object.values(latest.platforms)) entry.url = arm.apiUrl;
    assert.throws(
      () => fixLatestJson(latest, { repository: REPO, tag: TAG, assets: [ghAssets[0], arm] }),
      /windows-x86_64: the signature is for Yume_0\.2\.3_x64-setup\.exe, no setup file of the release matches it \(setup files: Yume_0\.2\.3_arm64-setup\.exe\)/,
    );
  });

  it("refuses a URL that leads to another file than the signed one", () => {
    const latest = draftLatest();
    latest.platforms = { "linux-x86_64": { signature: signature("yume_0.2.3_amd64.AppImage"), url: ghAssets[1].apiUrl } };
    assert.throws(() => fixLatestJson(latest, { repository: REPO, tag: TAG, assets: ghAssets }), /the signature is for yume_0\.2\.3_amd64\.AppImage, the URL points to Yume_0\.2\.3_x64-setup\.exe/);
  });

  it("finds the signed file after GitHub renamed it on upload", () => {
    // A space in the built file name becomes a dot in the release.
    const latest = draftLatest();
    for (const entry of Object.values(latest.platforms)) entry.signature = signature("Yume Beta_0.2.3_x64-setup.exe");
    const assets = [{ name: "Yume.Beta_0.2.3_x64-setup.exe", apiUrl: "a" }, { name: "Yume.Beta_0.2.3_arm64-setup.exe", apiUrl: "b" }];
    const fixed = fixLatestJson(latest, { repository: REPO, tag: TAG, assets });
    assert.equal(fixed.platforms["windows-x86_64"].url, `https://github.com/${REPO}/releases/download/${TAG}/Yume.Beta_0.2.3_x64-setup.exe`);
  });

  it("prefers the exact name to one that only looks alike", () => {
    const latest = draftLatest();
    const assets = [{ name: "Yume.0.2.3.x64.setup.exe", apiUrl: "a" }, ...ghAssets];
    const fixed = fixLatestJson(latest, { repository: REPO, tag: TAG, assets });
    assert.equal(fixed.platforms["windows-x86_64"].url, PUBLIC);
  });

  it("refuses two files that differ from the signed name only by separators", () => {
    const latest = draftLatest();
    for (const entry of Object.values(latest.platforms)) entry.signature = signature("Yume Beta_0.2.3_x64-setup.exe");
    const assets = [{ name: "Yume.Beta_0.2.3_x64-setup.exe", apiUrl: "a" }, { name: "Yume-Beta_0.2.3_x64-setup.exe", apiUrl: "b" }];
    assert.throws(
      () => fixLatestJson(latest, { repository: REPO, tag: TAG, assets }),
      /windows-x86_64: the signature is for Yume Beta_0\.2\.3_x64-setup\.exe, and Yume\.Beta_0\.2\.3_x64-setup\.exe, Yume-Beta_0\.2\.3_x64-setup\.exe differ from it only by separators: refusing to guess/,
    );
    // Other platforms too.
    latest.platforms = { "linux-x86_64": { signature: signature("yume beta.AppImage"), url: "https://api.github.com/repos/x/releases/assets/1" } };
    const images = [{ name: "yume.beta.AppImage" }, { name: "yume_beta.AppImage" }];
    assert.throws(() => fixLatestJson(latest, { repository: REPO, tag: TAG, assets: images }), /linux-x86_64: .* refusing to guess/);
  });

  it("refuses a URL to a look-alike when another file has the signed name exactly", () => {
    const latest = draftLatest();
    const assets = [...ghAssets, { name: "yume.AppImage", apiUrl: "https://api.github.com/x/1" }, { name: "yume AppImage", apiUrl: "https://api.github.com/x/2" }];
    latest.platforms = { "linux-x86_64": { signature: signature("yume.AppImage"), url: "https://api.github.com/x/2" } };
    assert.throws(() => fixLatestJson(latest, { repository: REPO, tag: TAG, assets }), /the signature is for yume\.AppImage, the URL points to yume AppImage/);
  });

  it("encodes file names", () => {
    const name = "Yume Beta_0.2.3_x64-setup.exe";
    const latest = draftLatest();
    for (const entry of Object.values(latest.platforms)) entry.signature = signature(name);
    const fixed = fixLatestJson(latest, { repository: REPO, tag: TAG, assets: [{ name, apiUrl: "a" }] });
    assert.equal(fixed.platforms["windows-x86_64"].url, `https://github.com/${REPO}/releases/download/${TAG}/Yume%20Beta_0.2.3_x64-setup.exe`);
  });

  it("refuses a latest.json from another version", () => {
    assert.throws(() => fixLatestJson(draftLatest(), { repository: REPO, tag: "v0.2.4", assets: ghAssets }), /version "0\.2\.3", the release is v0\.2\.4/);
  });

  it("refuses when the installer is missing or ambiguous", () => {
    assert.throws(() => fixLatestJson(draftLatest(), { repository: REPO, tag: TAG, assets: [ghAssets[0]] }), /no setup file of the release matches it \(setup files: none\)/);
    const latest = draftLatest();
    for (const entry of Object.values(latest.platforms)) entry.signature = "bm90IGEgc2lnbmF0dXJl";
    const two = [...ghAssets, { name: "Other_0.2.3_x64-setup.exe" }];
    assert.throws(() => fixLatestJson(latest, { repository: REPO, tag: TAG, assets: two }), /cannot tell the NSIS installer/);
  });

  it("refuses an unknown file for other platforms", () => {
    const latest = draftLatest();
    latest.platforms = { "darwin-aarch64": { signature: signature("Yume.app.tar.gz"), url: "https://api.github.com/repos/x/releases/assets/1" } };
    assert.throws(() => fixLatestJson(latest, { repository: REPO, tag: TAG, assets: ghAssets }), /darwin-aarch64: .* matches no file of the release/);
  });

  it("refuses bad input", () => {
    assert.throws(() => fixLatestJson(draftLatest(), { repository: "nope", tag: TAG, assets: ghAssets }), /Invalid repository/);
    assert.throws(() => fixLatestJson(draftLatest(), { repository: REPO, tag: "latest", assets: ghAssets }), /Invalid tag/);
    assert.throws(() => fixLatestJson({ version: "0.2.3", platforms: {} }, { repository: REPO, tag: TAG, assets: ghAssets }), /no platforms/);
    const unsigned = draftLatest();
    delete unsigned.platforms["windows-x86_64"].signature;
    assert.throws(() => fixLatestJson(unsigned, { repository: REPO, tag: TAG, assets: ghAssets }), /no signature/);
  });
});

describe("signedFile", () => {
  it("reads the file name from the trusted comment", () => {
    assert.equal(signedFile(signature()), SETUP);
    assert.equal(signedFile(undefined), undefined);
    assert.equal(signedFile("bm90IGEgc2lnbmF0dXJl"), undefined);
  });
});

describe("command line", () => {
  const script = new URL("./fix-latest-json.mjs", import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  const latestPath = join(dir, "latest.json");
  const assetsPath = join(dir, "assets.json");
  writeFileSync(latestPath, JSON.stringify(draftLatest()));
  writeFileSync(assetsPath, JSON.stringify({ assets: ghAssets }));

  it("prints the fixed file", () => {
    const run = spawnSync(process.execPath, [script, latestPath, assetsPath, REPO, TAG], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const fixed = JSON.parse(run.stdout);
    assert.equal(fixed.platforms["windows-x86_64"].url, PUBLIC);
  });

  it("fails without output on a mismatch", () => {
    const run = spawnSync(process.execPath, [script, latestPath, assetsPath, REPO, "v9.9.9"], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /the release is v9\.9\.9/);
  });

  it("explains its arguments", () => {
    const run = spawnSync(process.execPath, [script], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /Usage/);
  });
});
