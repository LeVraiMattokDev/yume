import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stableManifest } from "./stable-manifest.mjs";

test("Stable pairs both Tauri fallback keys with the matching signed installer", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yume-stable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const setup = "Yume_0.7.1_x64-setup.exe";
  const image = "Yume_0.7.1_amd64.AppImage";
  const signature = (name) => Buffer.from("trusted comment: timestamp:1\tfile:" + name).toString("base64");
  const generate = (tag) => stableManifest(dir, "0.7.1", "owner/yume", tag);
  writeFileSync(join(dir, setup), "windows");
  writeFileSync(join(dir, setup + ".sig"), signature(setup));
  assert.throws(() => generate(), /appimage/);
  writeFileSync(join(dir, image), "linux");
  assert.throws(() => generate(), /ENOENT/);
  writeFileSync(join(dir, image + ".sig"), signature(setup));
  assert.throws(() => generate(), /signature/);
  writeFileSync(join(dir, image + ".sig"), signature(image));
  assert.throws(() => generate("v0.7.2"), /version/);
  const { platforms } = generate();
  for (const [key, suffix, name] of [["linux-x86_64", "appimage", image], ["windows-x86_64", "nsis", setup]]) {
    assert.deepEqual(platforms[key], {
      url: "https://github.com/owner/yume/releases/download/v0.7.1/" + name,
      signature: signature(name),
    });
    assert.deepEqual(platforms[key + "-" + suffix], platforms[key]);
  }
  writeFileSync(join(dir, "other.AppImage"), "duplicate");
  assert.throws(() => generate(), /appimage/);
});
