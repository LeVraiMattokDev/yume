// Frame-by-frame recorder for the running app. The page clock, its CSS animations and the demo
// agent all run K times slower while frames are taken; the frames are then replayed K times faster.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
export const W = process.env.WORK;
/** Room kept free at the top of the phone: the island ends at 40, the app starts at 62. */
const SAFE = 62;
const { chromium } = createRequire(`${W}/yume-src/package.json`)("playwright-core");
export const demo = JSON.parse(readFileSync(`${W}/cap/ready.json`, "utf8"));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const setSlow = (k) => writeFileSync(demo.slow, String(k));

export async function launch(dpr = 2) {
  return chromium.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox", `--force-device-scale-factor=${dpr}`, "--hide-scrollbars"] });
}
export async function open(browser, { width = 1440, height = 810, dpr = 2, phone = false, theme = "day", k = 1 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: phone, isMobile: phone, locale: "en-US" });
  await context.addInitScript(([t, k]) => {
    window.__k = 1;
    const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), st = setTimeout.bind(window);
    let base = now(), virt = base;
    const vnow = () => virt + (now() - base) / window.__k;
    window.__slow = (n) => { virt = vnow(); base = now(); window.__k = n; };
    performance.now = vnow;
    window.requestAnimationFrame = (cb) => raf(() => cb(vnow()));
    window.setTimeout = (f, ms, ...a) => st(f, (ms || 0) * window.__k, ...a);
    if (window !== top) return;
    localStorage.setItem("yume.theme", JSON.stringify(t));
    localStorage.setItem("yume.panels", JSON.stringify({ tools: false, terminal: false }));
    localStorage.setItem("yume.seenVersion", "999.0.0");
  }, [theme, k]);
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto(demo.url);
  await page.getByRole("navigation", { name: "Threads" }).waitFor();
  await page.waitForFunction(() => { const s = document.querySelector(".yume-sky-in"); return s && s.getAnimations().every((a) => a.playState === "finished"); });
  const cdp = await context.newCDPSession(page);
  if (phone) await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: SAFE, bottom: 26, topMax: SAFE, bottomMax: 26 } });
  // The demo agent is not in the released app: its row leaves the agent list, as in a normal install.
  await page.evaluate(() => new MutationObserver(() => { for (const o of document.querySelectorAll("[role=option]")) if (/^Dream/.test(o.textContent.trim())) o.style.display = "none"; }).observe(document.body, { childList: true, subtree: true }));
  await cdp.send("Animation.enable");
  return { page, cdp, context };
}
/** The waiting requests, folded to their line. */
export async function fold(page) {
  const later = page.getByRole("button", { name: "Later", exact: true });
  for (let quiet = 0; quiet < 3; quiet++) { await page.waitForTimeout(150); if (!(await later.count())) continue; await later.first().click(); quiet = -1; }
}
export const thread = (page, title) => page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${title}`) }).first();

/** Records one view: frames with their film time (seconds), and pointer events for the drawn cursor. */
export class Take {
  constructor(name, view, k, zero = 0) { Object.assign(this, { name, ...view, k, zero, frames: [], events: [], at: { x: 0, y: 0 } }); this.dir = `${W}/cap/v5/takes/${name}`; rmSync(this.dir, { recursive: true, force: true }); mkdirSync(this.dir, { recursive: true }); }
  t() { return (performance.now() - this.t0) / 1000 / this.k; }
  async start(t0) {
    await this.page.evaluate((k) => { for (const w of [window]) w.__slow(k); }, this.k);
    await this.cdp.send("Animation.setPlaybackRate", { playbackRate: 1 / this.k });
    this.t0 = t0 ?? performance.now(); this.on = true;
    this.loop = (async () => {
      let n = 0; const writes = [];
      while (this.on) {
        const t = this.t();
        const { data } = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 93, optimizeForSpeed: true, ...(this.clip ? { clip: this.clip } : {}) });
        const t2 = this.t();
        const f = `${String(n++).padStart(5, "0")}.jpg`;
        writeFileSync(`${this.dir}/${f}`, Buffer.from(data, "base64")); this.frames.push([f, +((t + t2) / 2).toFixed(4)]);
      }
    })();
  }
  /** Waits in film time. */
  async wait(s) { await sleep(s * 1000 * this.k); }
  async until(t) { while (this.t() < t) await sleep(10); }
  /** The pointer travels on a cubic Bezier curve that bows well away from the straight line. It speeds up over the first
      two fifths and slows down over the rest, like a hand; the page really gets the moves. `bend`: share of the distance, its sign is the side. */
  async move(target, dur = 0.7, off, bend = 0.3) {
    const p = await point(target, off), a = { ...this.at }, s = this.t(), dx = p.x - a.x, dy = p.y - a.y;
    const c1 = { x: a.x + dx * 0.2 - dy * bend * 1.25, y: a.y + dy * 0.2 + dx * bend * 1.25 }, c2 = { x: a.x + dx * 0.76 - dy * bend * 0.75, y: a.y + dy * 0.76 + dx * bend * 0.75 };
    this.events.push({ type: "move", t: +s.toFixed(3), dur, from: a, c1, c2, x: p.x, y: p.y });
    for (;;) { const u = Math.min(1, (this.t() - s) / dur), w = 1 - (1 - u) ** 1.35, e = w ** 3 * (10 - 15 * w + 6 * w * w), v = 1 - e; const q = (i) => v ** 3 * a[i] + 3 * v * v * e * c1[i] + 3 * v * e * e * c2[i] + e ** 3 * p[i]; await this.page.mouse.move(q("x"), q("y")); if (u >= 1) break; await sleep(20); }
    this.at = p;
  }
  /** A click whose press falls at film time `t`. */
  async clickAt(t, target, dur = 0.6, off, bend) { await this.until(t - dur - 0.07 - this.zero); await this.click(target, dur, off, bend); }
  async upTo(t) { await this.until(t - this.zero); }
  async click(target, dur, off, bend) { if (target) await this.move(target, dur, off, bend); await this.wait(.06); this.events.push({ type: "click", t: +this.t().toFixed(3), x: this.at.x, y: this.at.y }); await this.page.mouse.down(); await this.wait(.05); await this.page.mouse.up(); }
  async type(text, cps = 22) { this.events.push({ type: "type", t: +this.t().toFixed(3), n: text.length, cps }); for (const c of text) { await this.page.keyboard.type(c); await this.wait((1 / cps) * (0.7 + Math.random() * 0.6)); } }
  mark(name) { this.events.push({ type: "mark", name, t: +this.t().toFixed(3) }); }
  async stop() { this.on = false; await this.loop; writeFileSync(`${this.dir}/take.json`, JSON.stringify({ name: this.name, k: this.k, zero: this.zero, frames: this.frames, events: this.events })); const d = this.frames.at(-1)[1]; console.log(this.name, this.frames.length, "frames", d.toFixed(2), "s film", (this.frames.length / d).toFixed(1), "fps"); console.log(JSON.stringify(this.events)); }
}
export async function point(target, off) {
  if ("x" in target && typeof target.x === "number") return target;
  const b = await target.boundingBox(); if (!b) throw new Error("no box"); return { x: b.x + b.width * (off?.[0] ?? .5), y: b.y + b.height * (off?.[1] ?? .5) };
}
/** The daemon's own protocol: starts demo turns while a view is being filmed. */
export async function daemon() {
  const { url, token } = JSON.parse(readFileSync(`${demo.data}/daemon.json`, "utf8"));
  const { PROTOCOL_VERSION } = await import("./protocol.mjs");
  const ws = new WebSocket(url); let seq = 0; const pending = new Map();
  await new Promise((ok, ko) => { ws.onopen = () => ws.send(JSON.stringify({ t: "auth", token, client: "film", protocol: PROTOCOL_VERSION })); ws.onerror = ko; ws.onmessage = ({ data }) => { const f = JSON.parse(data); if (f.t === "hello") ok(); if (f.t === "res") pending.get(f.id)?.(f); }; });
  return { call: (method, params = {}) => new Promise((ok, ko) => { const id = ++seq; pending.set(id, (f) => f.ok ? ok(f.result) : ko(new Error(f.error?.message))); ws.send(JSON.stringify({ t: "req", id, method, params })); }), close: () => ws.close() };
}
