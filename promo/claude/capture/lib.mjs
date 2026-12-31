// Frame-by-frame recorder for the running app. The page clock, its CSS animations and the demo
// agent all run K times slower while frames are taken; the frames are then replayed K times faster.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
export const W = process.env.WORK; // the work folder, see README.md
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
  constructor(name, view, k) { Object.assign(this, { name, ...view, k, frames: [], events: [], at: { x: 0, y: 0 } }); this.dir = `${W}/cap/takes/${name}`; rmSync(this.dir, { recursive: true, force: true }); mkdirSync(this.dir, { recursive: true }); }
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
  /** Eased pointer travel; the page really gets the moves, so hovers are its own. */
  async move(target, dur = 0.55, off) {
    const p = await point(target, off), from = { ...this.at }, s = this.t();
    this.events.push({ type: "move", t: +s.toFixed(3), dur, x: p.x, y: p.y });
    for (;;) { const u = Math.min(1, (this.t() - s) / dur), e = u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2; await this.page.mouse.move(from.x + (p.x - from.x) * e, from.y + (p.y - from.y) * e); if (u >= 1) break; await sleep(25); }
    this.at = p;
  }
  async click(target, dur, off) { if (target) await this.move(target, dur, off); await this.wait(.06); this.events.push({ type: "click", t: +this.t().toFixed(3), x: this.at.x, y: this.at.y }); await this.page.mouse.down(); await this.wait(.05); await this.page.mouse.up(); }
  async type(text, cps = 22) { this.events.push({ type: "type", t: +this.t().toFixed(3), n: text.length, cps }); for (const c of text) { await this.page.keyboard.type(c); await this.wait((1 / cps) * (0.7 + Math.random() * 0.6)); } }
  mark(name) { this.events.push({ type: "mark", name, t: +this.t().toFixed(3) }); }
  async stop() { this.on = false; await this.loop; writeFileSync(`${this.dir}/take.json`, JSON.stringify({ name: this.name, k: this.k, frames: this.frames, events: this.events })); const d = this.frames.at(-1)[1]; console.log(this.name, this.frames.length, "frames", d.toFixed(2), "s film", (this.frames.length / d).toFixed(1), "fps"); console.log(JSON.stringify(this.events)); }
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
