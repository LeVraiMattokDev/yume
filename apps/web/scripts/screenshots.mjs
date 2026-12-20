#!/usr/bin/env node
/**
 * Screenshots of the built site (run `pnpm --filter @yume/web build` first):
 *   pnpm --filter @yume/web screenshots [output-dir]
 * Serves dist/ on a local port, then captures the desktop (1440 px) and mobile (390 px) layouts
 * into screenshots/ (or output-dir). Env: CHROMIUM_PATH (default /usr/bin/chromium).
 */
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(web, "dist");
const out = resolve(process.argv[2] ?? join(web, "screenshots"));
if (!existsSync(join(dist, "index.html"))) {
  console.error("No build found: run `pnpm --filter @yume/web build` first.");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  const file = resolve(dist, `.${path.endsWith("/") ? `${path}index.html` : path}`);
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end("Not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });

/** Opens the page on a sky, with every image and font loaded and the painting in place. */
async function open({ width, height, scale, mobile = false, sky = "day" }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: "light",
    locale: "en-US",
  });
  await context.addInitScript((s) => localStorage.setItem("yume.sky", s), sky);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    for (const img of document.querySelectorAll("img")) img.loading = "eager";
    await document.fonts.ready;
    await Promise.all([...document.images].filter((img) => !img.hidden).map((img) => img.decode().catch(() => {})));
  });
  await page.waitForLoadState("networkidle");
  return page;
}

/** Scrolls a section to the top of the window and lets the scroll settle before a capture. */
async function scrollTo(page, selector, offset = 24) {
  await page.evaluate(
    ([sel, off]) => {
      const el = document.querySelector(sel);
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - off, behavior: "instant" });
    },
    [selector, offset],
  );
  await page.waitForTimeout(400);
}

/**
 * The sky is fixed to the window, like the app's: a full page capture paints it once, at the top,
 * and the sky's flat color below. The scrolled captures show what a visitor sees mid page.
 */
async function shot(page, name, fullPage = false) {
  const path = join(out, name);
  await page.screenshot({ path, fullPage });
  console.log(path);
}

const desktop = { width: 1440, height: 900, scale: 1 };
const mobile = { width: 390, height: 844, scale: 2, mobile: true };

let page = await open(desktop);
await shot(page, "desktop-1440-hero.png");
await shot(page, "desktop-1440-full-day.png", true);
await scrollTo(page, "#agents", 120);
await shot(page, "desktop-1440-scrolled-day.png");
await page.context().close();

page = await open({ ...desktop, sky: "dusk" });
await shot(page, "desktop-1440-full-dusk.png", true);
await scrollTo(page, "#skies", 40);
await shot(page, "desktop-1440-skies-dusk.png");
await page.context().close();

page = await open({ ...desktop, sky: "sunset" });
await shot(page, "desktop-1440-full-sunset.png", true);
await page.context().close();

page = await open(mobile);
await shot(page, "mobile-390-hero.png");
await shot(page, "mobile-390-full-day.png", true);
await page.context().close();

await browser.close();
server.close();
