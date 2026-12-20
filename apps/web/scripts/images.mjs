#!/usr/bin/env node
/**
 * Rebuilds the site's images from the repository's own sources, so they never drift from the app:
 *   - the app screenshots in docs/screenshots, as WebP at two widths (src/assets/shots);
 *   - the official logo (assets/brand/yume-logo-painted-moon.png), scaled down only, as PNG
 *     (src/assets/moon-*.png for the page, public/ for the favicon and the touch icon).
 *   - small copies of the five skies for the round sky swatches (src/assets/skies/*-swatch.webp).
 * Nothing is recolored or redrawn: Chromium decodes each file and scales it on a canvas.
 *   pnpm --filter @yume/web images
 * Env: CHROMIUM_PATH (default /usr/bin/chromium).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(web, "../..");
const shotsIn = resolve(repo, "docs/screenshots");
const shotsOut = resolve(web, "src/assets/shots");
const logo = resolve(repo, "assets/brand/yume-logo-painted-moon.png");
const skies = resolve(web, "src/assets/skies");

/** Screenshots used on the page, by name in docs/screenshots, with their output widths. */
const WIDTHS = [1600, 960];
const SHOTS = [
  "01-home",
  "05-agent-picker",
  "composer-redesign",
  "27-usage-models",
  "21-usage",
  "28-files",
  "29-browser",
  "02-thread-git",
  "03-terminal",
  "11-sunrise",
  "13-sunset",
  "08-dusk",
  "14-mist",
  "17-settings",
];
/** Smaller sources get their own widths, so every srcset width is the real one. */
const ONLY = { "header-buttons": [1200, 600] };

mkdirSync(shotsOut, { recursive: true });
mkdirSync(resolve(web, "public"), { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });
const page = await browser.newPage();

/** Scales an image down to `width` (never up) and encodes it; returns the bytes and the output size. */
async function scale(file, width, type, quality) {
  const mime = file.endsWith(".jpg") ? "image/jpeg" : "image/png";
  const dataUrl = `data:${mime};base64,${readFileSync(file).toString("base64")}`;
  const result = await page.evaluate(
    async ({ dataUrl, width, type, quality }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const w = Math.min(width, img.naturalWidth);
      const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((ok) => canvas.toBlob(ok, type, quality));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { base64: btoa(binary), w, h };
    },
    { dataUrl, width, type, quality },
  );
  return { bytes: Buffer.from(result.base64, "base64"), w: result.w, h: result.h };
}

for (const [name, widths] of [...SHOTS.map((n) => [n, WIDTHS]), ...Object.entries(ONLY)]) {
  for (const width of widths) {
    const out = await scale(resolve(shotsIn, `${name}.png`), width, "image/webp", 0.86);
    const file = resolve(shotsOut, `${name}-${width}.webp`);
    writeFileSync(file, out.bytes);
    console.log(`${name}-${width}.webp ${out.w}x${out.h} ${(out.bytes.length / 1024).toFixed(0)} KB`);
  }
}

for (const [size, file] of [
  [96, resolve(web, "src/assets/moon-96.png")],
  [32, resolve(web, "public/favicon-32.png")],
  [180, resolve(web, "public/apple-touch-icon.png")],
]) {
  const out = await scale(logo, size, "image/png");
  writeFileSync(file, out.bytes);
  console.log(`${file.slice(web.length + 1)} ${out.w}x${out.h} ${(out.bytes.length / 1024).toFixed(0)} KB`);
}

for (const sky of ["day", "sunrise", "sunset", "dusk", "mist"]) {
  const out = await scale(resolve(skies, `${sky}.jpg`), 192, "image/webp", 0.9);
  writeFileSync(resolve(skies, `${sky}-swatch.webp`), out.bytes);
  console.log(`skies/${sky}-swatch.webp ${out.w}x${out.h} ${(out.bytes.length / 1024).toFixed(1)} KB`);
}

await browser.close();
