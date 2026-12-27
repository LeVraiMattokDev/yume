import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFrameMessage, type ArtifactKind, type FromFrame, type ToFrame } from "@yume/protocol";
import { Chrome, findBrowser, type CdpEvent } from "../baku/chrome.ts";

export const SCREENS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
} as const;
export type ScreenName = keyof typeof SCREENS;

export interface Look {
  screen: ScreenName;
  /** Height of the whole page. */
  height: number;
  /** From top to bottom, `top` being how far the page was scrolled. */
  pictures: { top: number; jpeg: string }[];
  /** Script errors, files the frame refused, content wider than the screen. */
  problems: string[];
}

export interface Subject {
  kind: ArtifactKind;
  content: string;
  /** Where the page is first scrolled to, in pixels. */
  from?: number;
}

const MAX_PICTURES = 4;
/** A script that fails on every frame repeats itself: the first ones tell enough. */
const MAX_PROBLEMS = 12;
/** Fonts and libraries that never arrive do not hold the picture for longer than this. */
const LOAD_MS = 6_000;
/** What moves when a page opens has settled by then. */
const SETTLE_MS = 900;
const SCROLL_MS = 350;
const LIMIT_MS = 25_000;
const IDLE_MS = 60_000;

/** Hosts the frame of an artifact loads from (`frame.ts`). */
const HOSTS = ["cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];

/**
 * The policy of the frame does not cover everything that opens a connection (preconnect, WebRTC). Here
 * everything but the frame and its libraries goes through a proxy that does not exist.
 */
const confine = (frame: string) => [
  "--proxy-server=http://127.0.0.1:1",
  `--proxy-bypass-list=<-loopback>;${[new URL(frame).host, ...HOSTS].join(";")}`,
  // Its name, then the one it had before.
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Takes pictures of an artifact, in the frame the user sees it in. One browser for the daemon, without a
 * window, opened on the first look and closed when nobody looked for a minute.
 */
export class Looker {
  private browser: Promise<Eye> | null = null;
  /** The only frame that browser can reach. */
  private frame = "";
  private closing: Promise<void> = Promise.resolve();
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: NodeJS.Timeout | undefined;

  look(frame: string, subject: Subject, screens: ScreenName[]): Promise<Look[]> {
    const looks = this.queue.then(() => this.take(frame, subject, screens));
    this.queue = looks.catch(() => {});
    return looks;
  }

  /** For good, with the daemon: looks still waiting are refused, and none opens a browser again. */
  async stop(): Promise<void> {
    this.closed = true;
    await this.closeBrowser();
    await this.queue;
  }

  /** Done once every browser opened so far is gone, with its profile. */
  private closeBrowser(): Promise<void> {
    clearTimeout(this.idle);
    const gone = this.browser?.then((eye) => eye.close()).catch(() => {});
    this.browser = null;
    this.closing = Promise.all([this.closing, gone]).then(() => {});
    return this.closing;
  }

  private async take(frame: string, subject: Subject, screens: ScreenName[]): Promise<Look[]> {
    if (this.closed) throw new Error("Yume is closing");
    clearTimeout(this.idle);
    let limit: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      limit = setTimeout(() => reject(new Error("The page does not answer: a script may never end.")), LIMIT_MS);
    });
    try {
      return await Promise.race([this.takeAll(frame, subject, screens), tooLong]);
    } catch (err) {
      // Whatever went wrong, the next look starts from a new browser.
      await this.closeBrowser();
      throw err;
    } finally {
      clearTimeout(limit);
      if (this.browser) this.idle = setTimeout(() => void this.closeBrowser(), IDLE_MS).unref();
    }
  }

  private async takeAll(frame: string, subject: Subject, screens: ScreenName[]): Promise<Look[]> {
    if (this.frame !== frame) await this.closeBrowser();
    this.frame = frame;
    this.browser ??= Eye.open(frame);
    const eye = await this.browser;
    const looks: Look[] = [];
    for (const screen of screens) looks.push(await eye.look(frame, subject, screen));
    return looks;
  }
}

/** The tab an artifact is looked at in. */
interface Tab {
  sessionId: string;
  frameId: string;
  /** Where the scripts of the artifact run. A frame without an origin moves to a process of its own once it loads. */
  page: { sessionId: string; contextId: number; frameId: string } | null;
  ready: boolean;
  problems: Set<string>;
}

class Eye {
  private tab: Tab | null = null;
  private chrome!: Chrome;

  private constructor(private readonly profile: string) {}

  static async open(frame: string): Promise<Eye> {
    const app = findBrowser();
    if (!app) {
      throw new Error(
        "No browser on this machine to take the pictures with (Google Chrome, Microsoft Edge or Chromium). Reread the source with care instead, and tell the user you could not see the page.",
      );
    }
    const profile = mkdtempSync(join(tmpdir(), "yume-look-"));
    const eye = new Eye(profile);
    try {
      eye.chrome = await Chrome.launch({ app, profile, windowed: false, ...SCREENS.desktop, args: confine(frame), onEvent: (e) => eye.onEvent(e) });
    } catch (err) {
      await eye.forget();
      throw err;
    }
    return eye;
  }

  async close() {
    await this.chrome.close();
    await this.forget();
  }

  private async forget() {
    // Windows holds the files of a process a little longer than the process. `rmSync` does not try again there.
    await rm(this.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  async look(frame: string, { kind, content, from = 0 }: Subject, screen: ScreenName): Promise<Look> {
    const { width, height } = SCREENS[screen];
    const { targetId } = await this.chrome.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.chrome.send("Target.attachToTarget", { targetId, flatten: true });
    const tab: Tab = { sessionId, frameId: targetId, page: null, ready: false, problems: new Set() };
    this.tab = tab;
    try {
      const metrics = { width, height, deviceScaleFactor: screen === "phone" ? 1.5 : 1, mobile: false };
      await Promise.all([
        this.chrome.send("Emulation.setDeviceMetricsOverride", metrics, sessionId),
        this.watch(sessionId),
        this.chrome.send("Runtime.addBinding", { name: "yumeTell" }, sessionId),
        this.chrome.send("Page.enable", {}, sessionId),
        this.chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: LISTEN }, sessionId),
      ]);
      await this.chrome.send("Page.navigate", { url: frame }, sessionId);
      await until("the frame", async () => tab.ready && (await this.inPage(tab)));

      // Alone in its tab, the frame is its own parent: what it is sent goes to the page.
      const message: ToFrame = { type: "render", content: kind === "svg" ? sheet(content) : content, done: true };
      await this.chrome.send("Runtime.evaluate", { expression: `postMessage(${JSON.stringify(message)}, "*")` }, sessionId);
      await this.run(tab, LOADED);
      await wait(SETTLE_MS);

      const size = await this.run<{ width: number; height: number }>(tab, SIZE);
      const pictures: Look["pictures"] = [];
      const last = Math.max(0, size.height - height);
      for (let top = Math.min(from, last); pictures.length < MAX_PICTURES; top = Math.min(top + height, last)) {
        if (last > 0) {
          await this.run(tab, `scrollTo({ top: ${top}, behavior: "instant" })`);
          await wait(SCROLL_MS);
        }
        const { data } = await this.chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 82 }, sessionId);
        pictures.push({ top, jpeg: data });
        if (top >= last) break;
      }
      if (size.width > width + 1) tab.problems.add(`Wider than the screen: ${size.width} px on ${width}, so it scrolls sideways.`);
      return { screen, height: Math.max(size.height, height), pictures, problems: [...tab.problems] };
    } finally {
      this.tab = null;
      this.chrome.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  }

  private async run<T = unknown>({ page }: Tab, expression: string): Promise<T> {
    const { sessionId, contextId } = page!;
    const { result } = await this.chrome.send("Runtime.evaluate", { expression, contextId, awaitPromise: true, returnByValue: true }, sessionId);
    return result.value as T;
  }

  /** "ready" can come before the context it is about: the one known may still be the blank page the frame starts on. */
  private async inPage(tab: Tab): Promise<boolean> {
    return tab.page !== null && (await this.run<boolean>(tab, `"yume" in window`).catch(() => false));
  }

  private async watch(sessionId: string) {
    await Promise.all([
      this.chrome.send("Runtime.enable", {}, sessionId),
      this.chrome.send("Log.enable", {}, sessionId),
      this.chrome.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId),
    ]);
  }

  private onEvent({ method, params, sessionId }: CdpEvent) {
    const { tab } = this;
    if (!tab || !sessionId) return;
    switch (method) {
      case "Target.attachedToTarget":
        this.watch(params.sessionId).catch(() => {});
        return;
      case "Runtime.executionContextCreated": {
        const { id, auxData } = params.context;
        if (!auxData?.isDefault || auxData.frameId === tab.frameId) return;
        // An artifact may have frames of its own: the first one seen is the artifact's.
        if (tab.page && tab.page.frameId !== auxData.frameId) return;
        tab.page = { sessionId, contextId: id, frameId: auxData.frameId };
        return;
      }
      case "Runtime.bindingCalled": {
        const message = heard(params.payload);
        if (message?.type === "ready") tab.ready = true;
        else if (message?.type === "error") note(tab, `Script error: ${message.message}`);
        return;
      }
      case "Log.entryAdded": {
        const { level, text, url } = params.entry;
        const refused = /'(https?:\/\/[^']+)'.*Content Security Policy/s.exec(text)?.[1];
        if (refused) note(tab, `Blocked by the frame: ${refused}`);
        else if (level === "error") note(tab, url ? `${text} (${url})` : text);
      }
    }
  }
}

function note({ problems }: Tab, problem: string) {
  if (problems.size < MAX_PROBLEMS) problems.add(problem);
}

/** What the page told through the binding, which its own scripts can call with anything. */
export function heard(payload: unknown): FromFrame | null {
  try {
    return readFrameMessage(JSON.parse(String(payload)));
  } catch {
    return null;
  }
}

const LISTEN = `addEventListener("message", (e) => { if (e.source !== window) yumeTell(JSON.stringify(e.data)); });`;

const LOADED = `Promise.race([
  new Promise((done) => setTimeout(done, ${LOAD_MS})),
  new Promise((done) => (document.readyState === "complete" ? done() : addEventListener("load", done, { once: true }))).then(() => document.fonts.ready),
]).then(() => {})`;

const SIZE = `(({ scrollWidth, scrollHeight }) => ({ width: scrollWidth, height: scrollHeight }))(document.documentElement)`;

const sheet = (svg: string) =>
  `<!doctype html><style>body { display: grid; place-items: center; min-height: 100vh; margin: 0 } svg { max-width: 100%; max-height: 100vh }</style>${svg}`;

async function until(what: string, condition: () => Promise<boolean>) {
  const deadline = Date.now() + LOAD_MS;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`The browser did not open ${what}`);
    await wait(20);
  }
}
