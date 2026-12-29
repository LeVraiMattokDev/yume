import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join, parse } from "node:path";
import type { BakuDialog, BakuInput, BakuTab } from "@yume/protocol";
import { isAgentFile } from "../providers/edits.ts";
import { Chrome, type BrowserApp, type CdpEvent } from "./chrome.ts";
import { parseKeys, SHIFT, type KeyStroke } from "./keys.ts";
import { PAGE_SCRIPT, type Located, type PageText } from "./page-script.ts";

type Json = Record<string, any>;

/** Size of a Baku's screen, when it is not a real window. */
export const SCREEN = { width: 1280, height: 800 };

/** A document on the page. References start with its letter: "12" is in the page itself, "b12" in its first frame. */
interface Frame {
  letter: string;
  frameId: string;
  /** Frame around it; absent for the page itself. */
  parentId?: string;
  sessionId: string;
}

interface Tab {
  id: string;
  sessionId: string;
  title: string;
  url: string;
  /** Everything asked of a new tab is in place. Going somewhere before that can crash it. */
  ready: Promise<unknown>;
  loading: boolean;
  /** The document is there; some images or scripts may not be. */
  readable: boolean;
  /** Out of memory, most often: it takes nothing but a new address. */
  crashed: boolean;
  dialog: BakuDialog | null;
  /** Sessions of the frames that live in another process, with the session each one is embedded in. */
  children: Map<string, { frameId: string; parent: string }>;
  frames: Map<string, Frame>;
  letters: Map<string, string>;
  /** Opened to look at a page on the side: not one of the Baku's tabs. */
  aside: boolean;
  /** Lines of the page as the Baku last read it: later reads can tell what changed. */
  seen: Set<string>;
  /** Names of the controls it read, by reference. */
  names: Map<string, string>;
  chooser: { backendNodeId: number; frameId: string; sessionId: string } | null;
  view: { width: number; height: number };
}

export interface BrowserHooks {
  /** Tabs, titles or a dialog changed. */
  changed(): void;
  /** Base64 JPEG, while somebody watches. */
  frame(jpeg: string): void;
  pointer(x: number, y: number, click: boolean): void;
  closed(): void;
}

export interface BrowserOptions {
  app: BrowserApp;
  profile: string;
  downloads: string;
  windowed: boolean;
  hooks: BrowserHooks;
  /** Refuses an address before a page loads it; absent: every address is fine. */
  guard?: (url: string) => Promise<boolean>;
}

/** A refusal or a failure the Baku can act on: its message is told as is. */
export class BrowserError extends Error {}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(condition: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) return false;
    await wait(20);
  }
  return true;
}

/** Undefined when it takes longer than this. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  // What was left behind may still fail.
  work.catch(() => {});
  try {
    return await Promise.race([work, new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** Shortest time between two frames sent to a viewer. */
const FRAME_MS = 80;
/** A page that never finishes loading is used as it is after this long. */
const LOAD_MS = 15_000;
const LOAD_READABLE_MS = 3_000;
const MAX_FRAMES = 8;
const SMALLEST_FRAME = 40;
const MAX_NOTICES = 50;
const MAX_TAB_TRACKED = 4000;
const TRIM_TAB_TRACKED = 2000;

function trimSet<T>(set: Set<T>, max: number, keep: number) {
  if (set.size <= max) return;
  let drop = set.size - keep;
  for (const item of set) {
    if (drop-- <= 0) break;
    set.delete(item);
  }
}

function trimMap<K, V>(map: Map<K, V>, max: number, keep: number) {
  if (map.size <= max) return;
  let drop = map.size - keep;
  for (const key of map.keys()) {
    if (drop-- <= 0) break;
    map.delete(key);
  }
}

/** The browser of one Baku: its tabs, what is on them, its mouse and its keyboard. */
export class BakuBrowser {
  private readonly tabs = new Map<string, Tab>();
  private active: string | null = null;
  /** Page of the last tab, once all of them are gone. */
  private left = "about:blank";
  /** Session being streamed to the viewers. */
  private casting: string | null = null;
  /** Last picture of that session. */
  private latest: string | null = null;
  private watched = false;
  /** Things that happened on their own (alert, download, new tab), told with the next answer. */
  private notices: string[] = [];
  private readonly downloads = new Map<string, string>();
  private chrome!: Chrome;

  /** Where files arrive, out of the agent's sight: a page chooses their names. */
  private readonly incoming: string;

  private constructor(private readonly opts: BrowserOptions) {
    this.incoming = join(opts.profile, "yume-incoming");
  }

  static async open(opts: BrowserOptions): Promise<BakuBrowser> {
    const browser = new BakuBrowser(opts);
    const chrome = await Chrome.launch({ ...opts, ...SCREEN, onEvent: (e) => browser.onEvent(e) });
    browser.chrome = chrome;
    // Its page is saved then: a full disk must not stop the daemon.
    chrome.closed.then(() => opts.hooks.closed()).catch((err: unknown) => console.error("[baku]", err));
    try {
      await chrome.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: browser.incoming, eventsEnabled: true });
      await chrome.send("Target.setDiscoverTargets", { discover: true });
      await chrome.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      if (!(await until(() => browser.active !== null, 5000))) throw new BrowserError("The browser opened without a page");
    } catch (err) {
      // Left open, it would keep the profile and refuse the next one.
      await chrome.close();
      throw err;
    }
    return browser;
  }

  close() {
    return this.chrome.close();
  }

  /* Tabs */

  list(): BakuTab[] {
    return [...this.tabs.values()].filter((t) => !t.aside).map(({ id, title, url }) => ({ id, title, url }));
  }

  get activeTab(): string | null {
    return this.active;
  }

  get dialog(): BakuDialog | null {
    return (this.active && this.tabs.get(this.active)?.dialog) || null;
  }

  get url(): string {
    return (this.active && this.tabs.get(this.active)?.url) || this.left;
  }

  private current(): Tab {
    const tab = this.active ? this.tabs.get(this.active) : undefined;
    if (!tab) throw new BrowserError("No tab is open");
    return tab;
  }

  /** The tab in front, when its page can answer. */
  private free(): Tab {
    const tab = this.current();
    if (tab.dialog) throw new BrowserError(waitingFor(tab.dialog));
    if (tab.crashed) throw new BrowserError(CRASHED);
    return tab;
  }

  async show(id: string) {
    const tab = this.tabs.get(id);
    if (!tab) throw new BrowserError("This tab is closed");
    this.active = id;
    await this.chrome.send("Page.bringToFront", {}, tab.sessionId).catch(() => {});
    await this.cast();
    this.opts.hooks.changed();
  }

  async closeTab(id: string) {
    if (!this.tabs.has(id)) throw new BrowserError("This tab is closed");
    // The last tab becomes an empty one: closing it would close the browser.
    if (this.list().length === 1) return this.goto("about:blank");
    await this.chrome.send("Target.closeTarget", { targetId: id });
    await until(() => !this.tabs.has(id), 2000);
  }

  async newTab(url: string) {
    const { targetId } = await this.chrome.send("Target.createTarget", { url: "about:blank" });
    await until(() => this.tabs.has(targetId), 5000);
    await this.show(targetId);
    await this.goto(url);
  }

  /* Going places */

  async goto(url: string) {
    if (this.opts.guard && !(await this.opts.guard(url))) throw new BrowserError("This address is not allowed");
    await this.navigate(this.current(), url);
  }

  private async navigate(tab: Tab, url: string) {
    await tab.ready;
    tab.loading = true;
    tab.readable = false;
    tab.crashed = false;
    const answer = await within(LOAD_MS, this.chrome.send("Page.navigate", { url }, tab.sessionId));
    if (!answer) {
      tab.loading = false;
      void this.chrome.send("Page.stopLoading", {}, tab.sessionId).catch(() => {});
      throw new BrowserError(`Could not open ${url}: no answer`);
    }
    const { errorText } = answer;
    if (errorText) {
      tab.loading = false;
      // A link that starts a download ends its navigation at once.
      if (errorText === "net::ERR_ABORTED") return this.settle(tab);
      const reason = String(errorText).replace(/^net::ERR_/, "").replaceAll("_", " ").toLowerCase();
      throw new BrowserError(`Could not open ${url}: ${reason}`);
    }
    await this.settle(tab);
  }

  async move(where: "back" | "forward" | "reload") {
    const tab = this.current();
    if (where === "reload") {
      tab.loading = true;
      tab.readable = false;
      tab.crashed = false;
      await this.chrome.send("Page.reload", {}, tab.sessionId);
      return this.settle();
    }
    const { currentIndex, entries } = await this.chrome.send("Page.getNavigationHistory", {}, tab.sessionId);
    const entry = entries[currentIndex + (where === "back" ? -1 : 1)];
    if (!entry) throw new BrowserError(`There is no page to go ${where} to`);
    await this.chrome.send("Page.navigateToHistoryEntry", { entryId: entry.id }, tab.sessionId);
    await this.settle();
  }

  /** Waits until the page has loaded and stopped moving, within reason. */
  async settle(tab = this.current()) {
    await wait(150);
    const start = Date.now();
    await until(() => !tab.loading || tab.dialog !== null || (tab.readable && Date.now() - start > LOAD_READABLE_MS), LOAD_MS);
    await this.unlessDialog(tab, this.run(tab, this.page(tab), "quiet(250, 2000)")).catch(() => {});
  }

  /** A dialog or a crash freezes the page: whatever was asked of it would never answer. Undefined when a dialog opens. */
  private async unlessDialog<T>(tab: Tab, work: Promise<T>): Promise<T | undefined> {
    let over = false;
    const dialog = (async () => {
      while (!over && !tab.dialog && !tab.crashed) await wait(50);
      if (tab.crashed) throw new BrowserError(CRASHED);
      return undefined;
    })();
    // Whichever is left behind may still fail.
    work.catch(() => {});
    dialog.catch(() => {});
    try {
      return await Promise.race([work, dialog]);
    } finally {
      over = true;
    }
  }

  /** Asks the page something whose answer is needed. */
  private async ask(tab: Tab, method: string, params: Json, sessionId = tab.sessionId): Promise<Json> {
    const answer = await this.unlessDialog(tab, this.chrome.send(method, params, sessionId));
    if (!answer) throw new BrowserError(waitingFor(tab.dialog!));
    return answer;
  }

  /* Reading */

  private page = (tab: Tab): Frame => ({ letter: "", frameId: tab.id, sessionId: tab.sessionId });

  private async evaluate(tab: Tab, frame: Frame, call: string, byValue: boolean): Promise<Json> {
    const { executionContextId } = await this.ask(tab, "Page.createIsolatedWorld", { frameId: frame.frameId, worldName: "yume" }, frame.sessionId);
    const { result, exceptionDetails } = await this.ask(
      tab,
      "Runtime.evaluate",
      { expression: `${PAGE_SCRIPT}\n__yume.${call}`, contextId: executionContextId, returnByValue: byValue, awaitPromise: true },
      frame.sessionId,
    );
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result;
  }

  /** Calls one of the functions of the page script, in one frame. */
  private async run<T>(tab: Tab, frame: Frame, call: string): Promise<T> {
    return (await this.evaluate(tab, frame, call, true)).value as T;
  }

  /** The page's documents that are large enough to matter, the page itself first. */
  private async listFrames(tab: Tab): Promise<Frame[]> {
    const found: Frame[] = [];
    for (const sessionId of [tab.sessionId, ...tab.children.keys()]) {
      const tree = await this.ask(tab, "Page.getFrameTree", {}, sessionId).catch(() => null);
      const visit = (node: Json) => {
        const frameId = String(node.frame.id);
        let letter = "";
        if (frameId !== tab.id) {
          letter = tab.letters.get(frameId) ?? letterOf(tab.letters.size);
          tab.letters.set(frameId, letter);
        }
        found.push({ letter, frameId, sessionId, parentId: node.frame.parentId });
        for (const child of node.childFrames ?? []) visit(child);
      };
      if (tree) visit(tree.frameTree);
    }
    const shown: Frame[] = [];
    for (const frame of found) {
      if (shown.length < MAX_FRAMES && (await this.originOf(tab, frame))) shown.push(frame);
    }
    tab.frames = new Map(shown.map((f) => [f.letter, f]));
    return shown;
  }

  /** Where a frame starts on the screen; null when it is hidden or too small to matter. */
  private async originOf(tab: Tab, { frameId, sessionId }: Pick<Frame, "frameId" | "sessionId">): Promise<{ x: number; y: number } | null> {
    if (frameId === tab.id) return { x: 0, y: 0 };
    // The element that holds a frame belongs to the document around it, which may live in another process.
    const own = tab.children.get(sessionId);
    const around = own?.frameId === frameId ? own.parent : sessionId;
    try {
      const { backendNodeId } = await this.ask(tab, "DOM.getFrameOwner", { frameId }, around);
      const { model } = await this.ask(tab, "DOM.getBoxModel", { backendNodeId }, around);
      if (model.width < SMALLEST_FRAME || model.height < SMALLEST_FRAME) return null;
      const base = around === tab.sessionId ? { x: 0, y: 0 } : await this.originOf(tab, { frameId: tab.children.get(around)!.frameId, sessionId: around });
      return base && { x: base.x + model.content[0], y: base.y + model.content[1] };
    } catch {
      return null;
    }
  }

  private async readFrames(tab: Tab): Promise<PageText> {
    const page = await this.run<PageText>(tab, this.page(tab), 'read("")');
    for (const frame of await this.listFrames(tab)) {
      if (!frame.letter) continue;
      // A frame may go away while it is read.
      const part = await this.run<PageText>(tab, frame, `read("${frame.letter}")`).catch(() => null);
      if (!part?.lines.length) continue;
      page.lines.push(`--- Frame ${frame.letter} (${hostOf(part.url)}) ---`, ...part.lines);
      Object.assign(page.names, part.names);
    }
    return page;
  }

  /** The page as text, with the lines the Baku has not read yet. */
  async read(): Promise<{ page: PageText; fresh: string[] }> {
    const tab = this.free();
    const page = await this.readFrames(tab);
    this.rename(tab, page.title, page.url);
    const fresh = page.lines.filter((l) => !tab.seen.has(l));
    const nextSeen = new Set(page.lines);
    trimSet(nextSeen, MAX_TAB_TRACKED, TRIM_TAB_TRACKED);
    tab.seen = nextSeen;
    for (const [ref, name] of Object.entries(page.names)) {
      if (tab.names.has(ref)) tab.names.delete(ref);
      tab.names.set(ref, name);
    }
    trimMap(tab.names, MAX_TAB_TRACKED, TRIM_TAB_TRACKED);
    return { page, fresh };
  }

  /** Name of a control the Baku has read, for the titles of its actions. */
  nameOf(ref: string): string {
    return (this.active && this.tabs.get(this.active)?.names.get(ref)) || "";
  }

  /** The text of a page without its controls, read in a tab of its own. */
  async peek(url: string): Promise<string[]> {
    if (this.opts.guard && !(await this.opts.guard(url))) throw new BrowserError("This address is not allowed");
    const { targetId } = await this.chrome.send("Target.createTarget", { url: "about:blank", background: true });
    try {
      await until(() => this.tabs.has(targetId), 5000);
      const tab = this.tabs.get(targetId);
      if (!tab) throw new BrowserError("The page did not open");
      tab.aside = true;
      await this.navigate(tab, url);
      return await this.run<string[]>(tab, this.page(tab), "plainText()");
    } finally {
      await this.chrome.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  }

  async hasText(text: string): Promise<boolean> {
    const tab = this.free();
    for (const frame of await this.listFrames(tab)) {
      if (await this.run<boolean>(tab, frame, `hasText(${JSON.stringify(text)})`).catch(() => false)) return true;
    }
    return false;
  }

  /** Always the whole screen, as it is: cropping or scaling it here would shake the picture of those who watch. */
  async screenshot(quality = 65): Promise<string> {
    const { data } = await this.ask(this.free(), "Page.captureScreenshot", { format: "jpeg", quality });
    return data as string;
  }

  private pushNotice(notice: string) {
    if (this.notices.length >= MAX_NOTICES) this.notices.splice(0, this.notices.length - MAX_NOTICES + 1);
    this.notices.push(notice);
  }

  takeNotices(): string[] {
    const notices = this.notices;
    this.notices = [];
    return notices;
  }

  /* Acting */

  private frameOf(tab: Tab, ref: string): Frame {
    const letter = /^([a-z]*)\d+$/.exec(ref)?.[1];
    const frame = letter === "" ? this.page(tab) : letter && tab.frames.get(letter);
    if (!frame) throw new BrowserError(`There is no [${ref}] on this page. Read it again.`);
    return frame;
  }

  /** Brings an element into view and says what it is. */
  async locate(ref: string): Promise<Located> {
    const tab = this.free();
    const frame = this.frameOf(tab, ref);
    const found = await this.run<Located | null>(tab, frame, `locate("${ref}")`);
    if (!found) throw new BrowserError(`[${ref}] is gone. Read the page again.`);
    const origin = await this.originOf(tab, frame);
    if (!origin) throw new BrowserError(`[${ref}] is not visible.`);
    const coveredBy = found.coveredBy ?? (await this.coverOver(tab, frame, found));
    return { ...found, x: found.x + origin.x, y: found.y + origin.y, coveredBy };
  }

  /** What sits on top of a point of a frame, in the documents around it. */
  private async coverOver(tab: Tab, frame: Frame, { x, y }: { x: number; y: number }): Promise<string | null> {
    const around = [this.page(tab), ...tab.frames.values()].find((f) => f.frameId === frame.parentId);
    if (!around) return null;
    const { backendNodeId } = await this.ask(tab, "DOM.getFrameOwner", { frameId: frame.frameId }, around.sessionId);
    const { executionContextId } = await this.ask(tab, "Page.createIsolatedWorld", { frameId: around.frameId, worldName: "yume" }, around.sessionId);
    const { object } = await this.ask(tab, "DOM.resolveNode", { backendNodeId, executionContextId }, around.sessionId);
    const call = { functionDeclaration: `function (x, y) { ${PAGE_SCRIPT}\nreturn __yume.outOf(this, x, y); }`, objectId: object.objectId, arguments: [{ value: x }, { value: y }], returnByValue: true };
    const { value } = (await this.ask(tab, "Runtime.callFunctionOn", call, around.sessionId)).result;
    return value.coveredBy ?? this.coverOver(tab, around, value);
  }

  /** The element that has the keyboard, when there is one. */
  async focused(): Promise<Located | null> {
    const tab = this.free();
    const frames = await this.listFrames(tab);
    let frame: Frame | undefined = this.page(tab);
    while (frame) {
      const { objectId } = await this.evaluate(tab, frame, "focusedFrame()", false);
      if (!objectId) return this.run<Located | null>(tab, frame, "focused()");
      const { node } = await this.ask(tab, "DOM.describeNode", { objectId }, frame.sessionId);
      frame = frames.find((f) => f.frameId === node.frameId);
    }
    throw new BrowserError("The keyboard is in a part of the page that cannot be read. Click the control instead.");
  }

  private async viewOf(tab: Tab) {
    if (this.opts.windowed) {
      const { cssVisualViewport: v } = await this.ask(tab, "Page.getLayoutMetrics", {});
      tab.view = { width: v.clientWidth, height: v.clientHeight };
    }
    return tab.view;
  }

  private mouse(tab: Tab, type: string, at: { x: number; y: number }, extra: Json = {}) {
    return this.unlessDialog(tab, this.chrome.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, ...extra }, tab.sessionId));
  }

  private async pointAt(tab: Tab, at: { x: number; y: number }) {
    const view = await this.viewOf(tab);
    this.opts.hooks.pointer(at.x / view.width, at.y / view.height, false);
    // Time for the pointer drawn over the live screen to get there.
    if (this.watched) await wait(260);
    await this.mouse(tab, "mouseMoved", at);
  }

  async hover(at: { x: number; y: number }) {
    await this.pointAt(this.free(), at);
    await this.settle();
  }

  async click(at: { x: number; y: number }, clicks = 1) {
    const tab = this.free();
    await this.pointAt(tab, at);
    this.opts.hooks.pointer(at.x / tab.view.width, at.y / tab.view.height, true);
    for (let clickCount = 1; clickCount <= clicks; clickCount++) {
      await this.mouse(tab, "mousePressed", at, { button: "left", buttons: 1, clickCount });
      await this.mouse(tab, "mouseReleased", at, { button: "left", clickCount });
    }
    await this.settle();
  }

  /** Replaces the text of a field. */
  async write(ref: string, text: string) {
    const tab = this.free();
    await this.run(tab, this.frameOf(tab, ref), `selectText("${ref}")`);
    if (!text) {
      await this.unlessDialog(tab, this.stroke(tab, parseKeys("Backspace")!));
      return;
    }
    // Written in a few steps: autocompletes react, and whoever watches sees it happen.
    const size = Math.max(4, Math.ceil(text.length / 24));
    for (let i = 0; i < text.length && !tab.dialog; i += size) {
      await this.unlessDialog(tab, this.chrome.send("Input.insertText", { text: text.slice(i, i + size) }, tab.sessionId));
      if (this.watched) await wait(18);
    }
  }

  /** Dates, colors, sliders: fields that are set rather than typed in. Returns the value they kept. */
  async setValue(ref: string, value: string): Promise<string> {
    const tab = this.free();
    return this.run(tab, this.frameOf(tab, ref), `setValue("${ref}", ${JSON.stringify(value)})`);
  }

  /** Picks an option of a list by its text; the options there are when none matches. Null: not a list. */
  async choose(ref: string, option: string): Promise<{ chosen: string } | { options: string[] } | null> {
    const tab = this.free();
    return this.run(tab, this.frameOf(tab, ref), `choose("${ref}", ${JSON.stringify(option)})`);
  }

  private async stroke(tab: Tab, { key, code, keyCode, text, modifiers }: KeyStroke) {
    const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
    await this.chrome.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...event, ...(text ? { text } : {}) }, tab.sessionId);
    await this.chrome.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, tab.sessionId);
  }

  async press(stroke: KeyStroke) {
    const tab = this.free();
    await this.unlessDialog(tab, this.stroke(tab, stroke));
    await this.settle();
  }

  /** Turns the wheel over the middle of the page, `screens` screens down (up when negative). */
  async scroll(screens: number) {
    const tab = this.free();
    const { width, height } = await this.viewOf(tab);
    await this.mouse(tab, "mouseWheel", { x: width / 2, y: height / 2 }, { deltaX: 0, deltaY: Math.round(height * screens) });
    await this.settle();
  }

  async answerDialog(accept: boolean, text?: string) {
    const tab = this.current();
    if (!tab.dialog) throw new BrowserError("The page is not asking anything");
    tab.dialog = null;
    await this.chrome.send("Page.handleJavaScriptDialog", { accept, ...(text === undefined ? {} : { promptText: text }) }, tab.sessionId);
    this.opts.hooks.changed();
    await this.settle();
  }

  /** Address of the document that a file given to this picker goes to. */
  async addressOf(ref: string | null): Promise<string> {
    const tab = this.free();
    const frame = ref ? this.frameOf(tab, ref) : tab.chooser && { letter: "", ...tab.chooser };
    return frame ? this.run<string>(tab, frame, "address()") : tab.url;
  }

  /** Gives files to a file picker: the one behind `ref`, or the one a click just opened. */
  async upload(ref: string | null, files: string[]) {
    const tab = this.free();
    if (ref) {
      const frame = this.frameOf(tab, ref);
      const { objectId } = await this.evaluate(tab, frame, `element("${ref}")`, false);
      if (!objectId) throw new BrowserError(`[${ref}] is gone. Read the page again.`);
      await this.chrome.send("DOM.setFileInputFiles", { files, objectId }, frame.sessionId).catch(() => {
        throw new BrowserError(`[${ref}] does not take files. Click the button that adds a file, then upload without a ref.`);
      });
    } else {
      if (!tab.chooser) throw new BrowserError("No file picker is open. Click the button that adds a file first.");
      const { backendNodeId, sessionId } = tab.chooser;
      tab.chooser = null;
      await this.chrome.send("DOM.setFileInputFiles", { files, backendNodeId }, sessionId);
    }
    await this.settle();
  }

  /* The user's hands */

  async input(e: BakuInput) {
    const tab = this.current();
    if (tab.dialog) return;
    const at = (p: { x: number; y: number }) => ({ x: p.x * tab.view.width, y: p.y * tab.view.height });
    switch (e.type) {
      case "mouse": {
        const type = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" }[e.action];
        const held = { left: 1, right: 2, middle: 4, none: 0 }[e.button];
        await this.mouse(tab, type, at(e), { button: e.button, buttons: e.action === "up" ? 0 : held, clickCount: e.clicks, modifiers: e.modifiers });
        return;
      }
      case "wheel":
        await this.mouse(tab, "mouseWheel", at(e), { deltaX: e.dx, deltaY: e.dy, modifiers: e.modifiers });
        return;
      case "key": {
        const typed = e.key === "Enter" ? "\r" : [...e.key].length === 1 ? e.key : undefined;
        const text = (e.modifiers & ~SHIFT) === 0 ? typed : undefined;
        const event = { key: e.key, code: e.code, windowsVirtualKeyCode: e.keyCode, modifiers: e.modifiers };
        if (e.action === "up") await this.chrome.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, tab.sessionId);
        else await this.chrome.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...event, ...(text ? { text } : {}) }, tab.sessionId);
        return;
      }
      case "text":
        await this.chrome.send("Input.insertText", { text: e.text }, tab.sessionId);
    }
  }

  /* Live screen */

  async watch(on: boolean) {
    this.watched = on;
    // For whoever arrives after the others: a page that does not move sends nothing more.
    if (on && this.latest) this.opts.hooks.frame(this.latest);
    await this.cast();
  }

  /** Streams the active tab while somebody watches, and only that one. */
  private async cast() {
    const wanted = (this.watched && this.active && this.tabs.get(this.active)?.sessionId) || null;
    if (wanted === this.casting) return;
    const previous = this.casting;
    this.casting = wanted;
    this.latest = null;
    if (previous) await this.chrome.send("Page.stopScreencast", {}, previous).catch(() => {});
    // Another tab may have come to the front meanwhile.
    if (!wanted || this.casting !== wanted) return;
    await this.chrome
      .send("Page.startScreencast", { format: "jpeg", quality: 62, maxWidth: SCREEN.width, maxHeight: SCREEN.height, everyNthFrame: 1 }, wanted)
      .catch(() => {});
  }

  /* What the browser tells */

  private onEvent({ method, params, sessionId }: CdpEvent) {
    switch (method) {
      case "Target.attachedToTarget":
        void this.attach(String(params.sessionId), params.targetInfo, sessionId);
        return;
      case "Target.detachedFromTarget":
        this.detach(String(params.sessionId));
        return;
      case "Target.targetInfoChanged": {
        const tab = this.tabs.get(params.targetInfo.targetId);
        if (tab) this.rename(tab, params.targetInfo.title, params.targetInfo.url);
        return;
      }
      case "Browser.downloadWillBegin":
        this.downloads.set(params.guid, params.suggestedFilename);
        return;
      case "Browser.downloadProgress": {
        const name = this.downloads.get(params.guid);
        if (!name || params.state === "inProgress") return;
        this.downloads.delete(params.guid);
        const file = params.state === "completed" ? this.keep(params.guid, name) : null;
        this.pushNotice(file ? `Downloaded downloads/${file}` : `The download of ${name} stopped`);
        return;
      }
      // Also from a worker, which belongs to no tab.
      case "Fetch.requestPaused":
        if (sessionId) void this.screen(params, sessionId);
        return;
    }

    const tab = sessionId && [...this.tabs.values()].find((t) => t.sessionId === sessionId || t.children.has(sessionId));
    if (!tab) return;
    switch (method) {
      case "Page.frameStartedLoading":
        if (params.frameId !== tab.id) return;
        tab.loading = true;
        tab.readable = false;
        return;
      case "Page.domContentEventFired":
        if (sessionId === tab.sessionId) tab.readable = true;
        return;
      case "Page.frameStoppedLoading":
        if (params.frameId !== tab.id) return;
        tab.loading = false;
        void this.askTitle(tab);
        return;
      case "Inspector.targetCrashed":
        if (sessionId !== tab.sessionId) return;
        tab.crashed = true;
        tab.loading = false;
        return;
      case "Page.frameNavigated":
        if (params.frame.id !== tab.id) return;
        tab.seen = new Set();
        tab.names.clear();
        tab.letters.clear();
        tab.chooser = null;
        return;
      case "Page.javascriptDialogOpening":
        this.onDialog(tab, params);
        return;
      case "Page.javascriptDialogClosed":
        // Leaving the page closes it as well.
        if (!tab.dialog) return;
        tab.dialog = null;
        this.opts.hooks.changed();
        return;
      case "Page.fileChooserOpened":
        if (!params.backendNodeId) return;
        tab.chooser = { backendNodeId: params.backendNodeId, frameId: params.frameId, sessionId };
        this.pushNotice("The page opened a file picker: use upload to give it files.");
        return;
      case "Page.screencastFrame":
        // The user points on this picture: in a real window, its size changes with it.
        if (this.opts.windowed) tab.view = { width: params.metadata.deviceWidth, height: params.metadata.deviceHeight };
        if (sessionId === this.casting) this.opts.hooks.frame((this.latest = params.data));
        // The next frame only comes once this one is acknowledged: this sets the pace.
        setTimeout(() => void this.chrome.send("Page.screencastFrameAck", { sessionId: params.sessionId }, sessionId).catch(() => {}), FRAME_MS);
    }
  }

  /** Moves a file that arrived to the downloads, under a name that is free and means nothing to an agent. */
  private keep(guid: string, suggested: string): string | null {
    const { downloads } = this.opts;
    let plain = suggested.replace(/[\\/:\x00-\x1f]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "") || "download";
    if (isAgentFile(downloads, plain)) plain += ".txt";
    const { name, ext } = parse(plain);
    let file = plain;
    for (let i = 1; existsSync(join(downloads, file)); i++) file = `${name} (${i})${ext}`;
    try {
      mkdirSync(downloads, { recursive: true });
      renameSync(join(this.incoming, guid), join(downloads, file));
      return file;
    } catch (err) {
      console.error("[baku]", err);
      return null;
    }
  }

  /** The browser is slow to tell a new title: the page itself knows it as soon as it is loaded. */
  private async askTitle(tab: Tab) {
    // In the world of the page script: the page could answer anything in its own.
    const about = await this.run<{ title: string; url: string }>(tab, this.page(tab), "about()").catch(() => null);
    if (about) this.rename(tab, about.title, about.url);
  }

  private rename(tab: Tab, title: string, url: string) {
    if (tab.title === title && tab.url === url) return;
    tab.title = title;
    tab.url = url;
    this.opts.hooks.changed();
  }

  private onDialog(tab: Tab, { type, message }: Json) {
    if (type === "confirm" || type === "prompt") {
      tab.dialog = { kind: type, message };
      this.opts.hooks.changed();
      return;
    }
    // Nothing to decide in an alert, and leaving a page is what was asked.
    if (type === "alert") this.pushNotice(`The page said: "${message}"`);
    void this.chrome.send("Page.handleJavaScriptDialog", { accept: true }, tab.sessionId).catch(() => {});
  }

  /** Nothing is asked of an address that is not allowed, whatever page, link or redirect led there. */
  private async screen({ requestId, request }: Json, sessionId: string) {
    const allowed = await this.opts.guard!(request.url).catch(() => false);
    const answer = allowed ? this.chrome.send("Fetch.continueRequest", { requestId }, sessionId) : this.chrome.send("Fetch.failRequest", { requestId, errorReason: "AccessDenied" }, sessionId);
    await answer.catch(() => {});
  }

  /** A new page or frame is held until it is set up, so that nothing on it is missed. */
  private async attach(sessionId: string, target: Json, parent: string | undefined) {
    const setUp: Promise<unknown>[] = [];
    const send = (method: string, params?: Json) => setUp.push(this.chrome.send(method, params, sessionId));
    if (target.type === "page" || target.type === "iframe") {
      send("Page.enable");
      send("Page.setInterceptFileChooserDialog", { enabled: true });
      send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    }
    // Also the requests of workers, which go on without their page.
    if (this.opts.guard) send("Fetch.enable");
    if (target.type === "page") {
      if (!this.opts.windowed) {
        send("Emulation.setDeviceMetricsOverride", { ...SCREEN, deviceScaleFactor: 1, mobile: false });
        send("Emulation.setScrollbarsHidden", { hidden: true });
      }
      // Pages behave as if their tab was in front, even when it is not.
      send("Emulation.setFocusEmulationEnabled", { enabled: true });
      const first = this.tabs.size === 0;
      this.tabs.set(target.targetId, {
        id: target.targetId,
        sessionId,
        title: target.title,
        url: target.url,
        ready: Promise.resolve(),
        loading: false,
        readable: false,
        crashed: false,
        dialog: null,
        children: new Map(),
        frames: new Map(),
        letters: new Map(),
        aside: false,
        seen: new Set(),
        names: new Map(),
        chooser: null,
        view: { ...SCREEN },
      });
      // A page opened by another one comes to the front, as it would for anybody.
      if (first || target.openerId) this.active = target.targetId;
      if (!first && target.openerId) this.pushNotice("The page opened a new tab, now in front.");
    } else if (target.type === "iframe" && parent) {
      const tab = [...this.tabs.values()].find((t) => t.sessionId === parent || t.children.has(parent));
      tab?.children.set(sessionId, { frameId: target.targetId, parent });
    }
    send("Runtime.runIfWaitingForDebugger");
    // A page can close while it is being set up.
    const ready = Promise.allSettled(setUp);
    const tab = this.tabs.get(target.targetId);
    if (tab) tab.ready = ready;
    await ready;
    if (!tab) return;
    await this.cast();
    this.opts.hooks.changed();
  }

  private detach(sessionId: string) {
    for (const tab of this.tabs.values()) {
      tab.children.delete(sessionId);
      if (tab.sessionId !== sessionId) continue;
      this.tabs.delete(tab.id);
      if (this.active === tab.id) {
        this.active = this.list().at(-1)?.id ?? null;
        this.left = tab.url;
      }
      void this.cast();
      this.opts.hooks.changed();
    }
  }
}

/** "b" to "z", then "cb", "cc"... */
const letterOf = (n: number) => [...n.toString(25)].map((digit) => String.fromCharCode(98 + parseInt(digit, 25))).join("");

const CRASHED = "The page crashed. Open it again, or go elsewhere.";
const waitingFor = (dialog: BakuDialog) => `The page is asking: "${dialog.message}". Answer it with dialog first.`;

export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
