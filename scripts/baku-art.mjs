#!/usr/bin/env node
/**
 * Turns the painted layers of a Baku (`assets/baku`, all in indigo) into the pictures of the app:
 *   node scripts/baku-art.mjs
 * Env: CHROMIUM_PATH (default /usr/bin/chromium).
 *
 * In `apps/desktop/public/bakus`, for every coat of `coats.json`:
 * - `<coat>.webp`: the layers of the puppet side by side, cut out and placed by `puppet.json`;
 * - `<coat>-asleep.webp`: the sleeping pose;
 * - `portraits.webp`: the heads alone in one strip, for the small sizes.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const root = new URL("../", import.meta.url);
const ui = new URL("apps/desktop/src/components/baku/", root);
const out = new URL("apps/desktop/public/bakus/", root);
const coats = JSON.parse(readFileSync(new URL("coats.json", ui), "utf8"));

/** The stage is a square this wide, in pixels of the paintings. */
const STAGE = 1314;
/**
 * `cut`: rectangle taken from the painting; `scale` and `at`: where its origin lands on the stage;
 * `fade`: how the end that joins the rest melts into it.
 */
const LAYERS = {
  tail: { file: "tail", cut: [190, 132, 950, 1010], scale: 0.33, at: [773, 864] },
  body: { file: "body", cut: [248, 731, 730, 519], scale: 1, at: [30, 60] },
  bodyOnePaw: { file: "body-one-paw", cut: [244, 728, 742, 522], scale: 1, at: [30, 60] },
  earLeft: { file: "ears", cut: [35, 175, 362, 362], scale: 1, at: [-3, 60] },
  earRight: { file: "ears", cut: [855, 175, 362, 362], scale: 1, at: [56, 60] },
  head: { file: "head", cut: [38, 46, 1170, 1130], scale: 0.93, at: [73.5, -47] },
  trunk: { file: "trunk", cut: [336, 143, 574, 985], scale: 0.575, at: [310, 372], fade: { center: [622, 660], radius: [270, 430], side: "above" } },
  paw: { file: "raised-paw", cut: [487, 191, 274, 830], scale: 0.85, at: [-93, 335], fade: { center: [627, 880], radius: [130, 130], side: "below" } },
};
/** Size of the stage in the pictures: twice the largest one on screen. */
const PUPPET_PX = 540;
const ASLEEP = { file: "asleep", cut: [209, 73, 1100, 901], width: 480 };
/** The head from ear to ear, the ears drawn closer so that the face stays large. */
const PORTRAIT = { px: 128, from: [92, -86], size: 1120, earsIn: 50 };

const files = [...new Set([...Object.values(LAYERS).map((l) => l.file), ASLEEP.file])];
const paintings = Object.fromEntries(files.map((f) => [f, `data:image/webp;base64,${readFileSync(new URL(`assets/baku/${f}.webp`, root)).toString("base64")}`]));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });
const page = await browser.newPage();
const made = await page.evaluate(paint, { paintings, coats, LAYERS, STAGE, PUPPET_PX, ASLEEP, PORTRAIT });
await browser.close();

mkdirSync(out, { recursive: true });
for (const [name, url] of Object.entries(made.pictures)) writeFileSync(new URL(`${name}.webp`, out), Buffer.from(url.split(",")[1], "base64"));
writeFileSync(new URL("puppet.json", ui), `${JSON.stringify(made.puppet, null, 2)}\n`);
console.log(`${Object.keys(made.pictures).length} pictures in apps/desktop/public/bakus`);

/** Runs in the page, for its canvas. */
async function paint({ paintings, coats, LAYERS, STAGE, PUPPET_PX, ASLEEP, PORTRAIT }) {
  const images = {};
  for (const [name, url] of Object.entries(paintings)) {
    images[name] = new Image();
    images[name].src = url;
    await images[name].decode();
  }
  const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
  const smooth = (t) => {
    const x = Math.min(1, Math.max(0, t));
    return x * x * (3 - 2 * x);
  };

  const linear = Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
  const encode = (v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
  const toLab = (r, g, b) => {
    const [lr, lg, lb] = [linear[r], linear[g], linear[b]];
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const toRgb = (L, a, b) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
  };
  const hex = (color) => toLab(...[1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)));

  /** Moves each pixel toward the new coat as far as it is indigo: clouds only take a hint of it, cheeks stay rosy. */
  const dye = (image, fade, coat) => {
    const c = canvas(image.width, image.height);
    const x = c.getContext("2d");
    x.drawImage(image, 0, 0);
    const picture = x.getImageData(0, 0, c.width, c.height);
    const d = picture.data;
    const from = hex(coats.indigo.base);
    const to = hex(coats[coat].base);
    const chroma2 = from[1] ** 2 + from[2] ** 2;
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      if (coat !== "indigo") {
        const lab = toLab(d[i], d[i + 1], d[i + 2]);
        const share = Math.min(1.15, Math.max(0, (lab[1] * from[1] + lab[2] * from[2]) / chroma2));
        const rgb = toRgb(...lab.map((v, k) => v + share * (to[k] - from[k])));
        [d[i], d[i + 1], d[i + 2]] = rgb;
      }
      if (fade) {
        const px = (i >> 2) % c.width;
        const py = Math.floor((i >> 2) / c.width);
        const beyond = fade.side === "above" ? fade.center[1] - py : py - fade.center[1];
        const far = Math.hypot((px - fade.center[0]) / fade.radius[0], (py - fade.center[1]) / fade.radius[1]);
        d[i + 3] *= 1 - smooth(beyond / 90) * smooth((far - 0.3) / 0.6);
      }
    }
    x.putImageData(picture, 0, 0);
    return c;
  };

  // Where each layer goes: on the stage, and in the picture (in rows, the tallest first).
  const k = PUPPET_PX / STAGE;
  const GAP = 4;
  const WIDTH = 900;
  const cells = {};
  let [left, top, row] = [0, 0, 0];
  for (const [name, l] of Object.entries(LAYERS).sort(([, a], [, b]) => b.cut[3] * b.scale - a.cut[3] * a.scale)) {
    const w = Math.ceil(l.cut[2] * l.scale * k);
    const h = Math.ceil(l.cut[3] * l.scale * k);
    if (left + w > WIDTH) [left, top, row] = [0, top + row + GAP, 0];
    const on = (axis) => Number(((l.at[axis] + l.cut[axis] * l.scale) / STAGE).toFixed(4));
    cells[name] = { x: left, y: top, w, h, left: on(0), top: on(1) };
    left += w + GAP;
    row = Math.max(row, h);
  }
  const size = { width: WIDTH, height: top + row };

  const names = Object.keys(coats);
  const LARGE = 4;
  let strip = canvas(PORTRAIT.px * LARGE * names.length, PORTRAIT.px * LARGE);
  const pictures = {};
  names.forEach((coat, place) => {
    const dyed = Object.fromEntries(Object.entries(LAYERS).map(([name, l]) => [name, dye(images[l.file], l.fade, coat)]));
    const draw = (x, name, dx = 0) => {
      const { cut, scale, at } = LAYERS[name];
      x.drawImage(dyed[name], ...cut, at[0] + dx + cut[0] * scale, at[1] + cut[1] * scale, cut[2] * scale, cut[3] * scale);
    };

    const sheet = canvas(size.width, size.height);
    const s = sheet.getContext("2d");
    s.imageSmoothingQuality = "high";
    for (const [name, cell] of Object.entries(cells)) s.drawImage(dyed[name], ...LAYERS[name].cut, cell.x, cell.y, cell.w, cell.h);
    pictures[coat] = sheet.toDataURL("image/webp", 0.86);

    const { cut, width } = ASLEEP;
    const bed = canvas(width, (width * cut[3]) / cut[2]);
    const b = bed.getContext("2d");
    b.imageSmoothingQuality = "high";
    b.drawImage(dye(images[ASLEEP.file], null, coat), ...cut, 0, 0, bed.width, bed.height);
    pictures[`${coat}-asleep`] = bed.toDataURL("image/webp", 0.86);

    const p = strip.getContext("2d");
    p.save();
    p.imageSmoothingQuality = "high";
    p.translate(place * PORTRAIT.px * LARGE, 0);
    p.scale((PORTRAIT.px * LARGE) / PORTRAIT.size, (PORTRAIT.px * LARGE) / PORTRAIT.size);
    p.translate(-PORTRAIT.from[0], -PORTRAIT.from[1]);
    draw(p, "earLeft", PORTRAIT.earsIn);
    draw(p, "earRight", -PORTRAIT.earsIn);
    draw(p, "head");
    draw(p, "trunk");
    p.restore();
  });
  // Halved step by step: in one go, the fur turns to noise.
  while (strip.height > PORTRAIT.px) {
    const half = canvas(strip.width / 2, strip.height / 2);
    half.getContext("2d").drawImage(strip, 0, 0, half.width, half.height);
    strip = half;
  }
  pictures.portraits = strip.toDataURL("image/webp", 0.9);
  return { pictures, puppet: { stage: PUPPET_PX, sheet: size, layers: cells } };
}
