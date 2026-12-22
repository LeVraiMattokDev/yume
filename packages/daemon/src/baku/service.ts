import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { join } from "node:path";
import { nanoid } from "nanoid";
import { NOTHING_NEW, type Baku, type BakuAllowed, type BakuInput, type BakuList, type BakuLook, type BakuNote, type BakuRoutine, type BakuState, type BakuTrust, type Message, type RoutineTrigger, type Thread } from "@yume/protocol";
import { addressAllowed } from "../browser.ts";
import { RpcError } from "../errors.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { SettingsService } from "../settings.ts";
import { newId, type Store } from "../store.ts";
import type { ThreadService } from "../threads.ts";
import { INTERRUPTED, STEERED, type EventBus, type TurnRunner } from "../turns.ts";
import { buildBrief } from "./brief.ts";
import { BakuBrowser, BrowserError } from "./browser.ts";
import { findBrowser, openOrdinaryWindow, type OrdinaryWindow } from "./chrome.ts";
import { comparePages, describeChange, LATE_MS, nextRun } from "./schedule.ts";
import type { BakuStore } from "./store.ts";

export interface BakuDeps {
  store: Store;
  data: BakuStore;
  providers: ProviderRegistry;
  settings: SettingsService;
  threads: ThreadService;
  turns: TurnRunner;
  bus: EventBus;
  dataDir: string;
  /** The daemon runs on another machine than the user's: no window there, and only public addresses. */
  remote: boolean;
}

export interface NewBaku {
  name: string;
  look: BakuLook;
  job: string;
  trust: BakuTrust;
  windowed?: boolean;
  providerId?: string;
  model?: string | null;
  effort?: string | null;
}

export interface RoutineInput {
  title: string;
  prompt: string;
  trigger: RoutineTrigger;
  enabled: boolean;
}

/** What only exists while the daemon runs. */
interface Live {
  browser: BakuBrowser | null;
  opening: Promise<BakuBrowser> | null;
  /** Its profile is being deleted: the next browser waits for a new one. */
  erasing: Promise<void> | null;
  /** Ordinary window the user signs in with, from the moment they ask for it. */
  window: OrdinaryWindow | null;
  holder: "baku" | "user";
  watchers: number;
  usedAt: number;
  shotAt: number | null;
  /** Undefined: not read from the conversation yet. */
  said: BakuState["said"] | undefined;
  /** One action at a time, in the order they were asked. */
  queue: Promise<unknown>;
}

const TICK_MS = 15_000;
/** A browser nobody uses closes after this long. It comes back where it was. */
const IDLE_MS = 5 * 60_000;
/** Beyond this many open browsers, the one idle for longest closes first. */
const MAX_OPEN = 6;
const SHOT_QUALITY = 45;
const ERASE_TRIES = 25;
const SAID_LENGTH = 400;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Whether every address a page's host resolves to is a public one. */
async function isPublic(url: string): Promise<boolean> {
  const { protocol, hostname } = new URL(url);
  // Documents that come from nowhere: empty frames, and those a page writes itself.
  if (protocol === "about:" || protocol === "blob:" || protocol === "data:") return true;
  if (protocol !== "http:" && protocol !== "https:") return false;
  const found = await lookup(hostname.replace(/^\[|\]$/g, ""), { all: true });
  return found.length > 0 && found.every((a) => addressAllowed(a.address, "remote"));
}

/** What the browser refuses is told to the user as is. */
const refusal = (err: unknown) => (err instanceof BrowserError ? new RpcError("bad_request", err.message) : err);

/** What was said in a turn, without the tools it went through. */
const wordsOf = (messages: Message[]) => messages.flatMap((m) => (m.role === "assistant" ? m.parts : [])).flatMap((p) => (p.kind === "text" ? p.text.trim() : [])).join("\n\n");

/** The latest answer worth telling, cut to what a card shows. */
function lastWords(messages: Message[]): BakuState["said"] {
  for (const { role, parts, updatedAt } of messages.toReversed()) {
    const last = role === "assistant" ? parts.findLast((p) => p.kind === "text") : undefined;
    const said = last?.text.trim();
    if (said && said !== NOTHING_NEW && !said.endsWith(INTERRUPTED) && !said.endsWith(STEERED)) return { text: [...said].slice(0, SAID_LENGTH).join(""), at: updatedAt };
  }
  return null;
}

/** Creates the Bakus, runs their browsers, and wakes them for their routines. */
export class BakuService {
  private readonly live = new Map<string, Live>();
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  /** Bakus waiting for another one's answer: a circle would wait forever. */
  private asking: { from: string; to: string }[] = [];

  constructor(private readonly deps: BakuDeps) {
    deps.bus.on("event", (e) => {
      if (e.type === "settings.updated" && !e.settings.bakus) void this.sleepAll();
      if (e.type !== "turn.started" && e.type !== "turn.completed" && e.type !== "turn.failed" && e.type !== "messages.removed") return;
      const bakuId = deps.store.getThread(e.threadId)?.bakuId;
      if (!bakuId) return;
      const live = this.liveOf(bakuId);
      live.usedAt = Date.now();
      if (e.type === "turn.started") {
        // The user is done with the mouse once they ask for something; a routine or another Baku waits for them.
        if (!deps.turns.current(e.threadId)?.origin) this.handBack(bakuId);
        return;
      }
      live.said = undefined;
      this.publishState(bakuId);
    });
  }

  start() {
    // Left behind if Yume was closed in the middle of a deletion.
    void rm(this.trash, { recursive: true, force: true }).catch(() => {});
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  async stop() {
    clearInterval(this.timer);
    await this.sleepAll();
  }

  get enabled(): boolean {
    return this.deps.settings.get().bakus;
  }

  /* Bakus */

  require(bakuId: string): Baku {
    const baku = this.deps.data.get(bakuId);
    if (!baku) throw new RpcError("not_found", "Baku not found");
    return baku;
  }

  list(): BakuList {
    const bakus = this.deps.data.list();
    return { bakus, states: bakus.map((b) => this.state(b.id)), browser: findBrowser()?.label ?? null };
  }

  async create(input: NewBaku): Promise<Baku> {
    const { data, threads, providers, settings, bus } = this.deps;
    if (!this.enabled) throw new RpcError("bad_request", "Turn on Bakus in Settings first");
    const providerId = input.providerId ?? settings.get().defaultProviderId ?? "claude-code";
    this.assertDrives(providerId);
    if (input.windowed && this.deps.remote) throw new RpcError("bad_request", "No window on a remote machine");
    const id = newId("baku");
    mkdirSync(this.filesDir(id), { recursive: true });
    const thread = await threads.create({
      providerId,
      model: input.model,
      effort: input.effort,
      title: input.name,
      // Its files are its own; commands, when its agent has them, are always asked.
      mode: "auto-accept-edits",
      baku: { id, cwd: this.filesDir(id) },
    });
    const now = Date.now();
    const baku: Baku = {
      id,
      name: input.name,
      look: input.look,
      job: input.job,
      trust: input.trust,
      windowed: input.windowed ?? false,
      threadId: thread.id,
      createdAt: now,
      updatedAt: now,
    };
    data.insert(baku);
    bus.publish({ type: "baku.updated", baku });
    this.publishState(id);
    return baku;
  }

  /** A Baku lives through Yume's tools: an agent that cannot call them could only talk. */
  assertDrives(providerId: string) {
    const adapter = this.deps.providers.get(providerId);
    if (!adapter) throw new RpcError("bad_request", `Unknown provider: ${providerId}`);
    if (!adapter.descriptor.capabilities.mcp) throw new RpcError("bad_request", `${adapter.descriptor.label} cannot use a browser`);
  }

  async update(bakuId: string, patch: Partial<Pick<Baku, "name" | "look" | "job" | "trust" | "windowed">>): Promise<Baku> {
    const { data, store, bus } = this.deps;
    const before = this.require(bakuId);
    if (patch.windowed && this.deps.remote) throw new RpcError("bad_request", "No window on a remote machine");
    const baku = data.update(bakuId, patch);
    bus.publish({ type: "baku.updated", baku });
    if (baku.name !== before.name) bus.publish({ type: "thread.updated", thread: store.updateThread(baku.threadId, { title: baku.name }) });
    // The browser comes back in its new form with the next action.
    if (baku.windowed !== before.windowed) await this.sleep(bakuId);
    return baku;
  }

  async delete(bakuId: string): Promise<void> {
    const { store, bus } = this.deps;
    const baku = this.require(bakuId);
    const thread = store.getThread(baku.threadId)!;
    await this.stopTurn(baku);
    await this.closeEverything(bakuId);
    // A message may have come in while the browser closed.
    await this.stopTurn(baku);
    store.deleteThread(baku.threadId);
    // Whatever opened it again meanwhile: from here on, nothing can.
    await this.closeEverything(bakuId);
    this.live.delete(bakuId);
    bus.publish({ type: "thread.deleted", threadId: baku.threadId, projectId: thread.projectId });
    bus.publish({ type: "baku.deleted", bakuId });
    for (const path of [this.dir(bakuId), this.attachmentsDir(baku)]) {
      await this.erase(path).catch((err: unknown) => console.error(`[baku] could not delete ${path}`, err));
    }
  }

  /** Empties the conversation; the agent starts a new session and gets its brief again. */
  async clear(bakuId: string): Promise<void> {
    const { store, bus } = this.deps;
    const baku = this.require(bakuId);
    await this.stopTurn(baku);
    const messages = store.listMessages(baku.threadId);
    if (!messages.length) return;
    store.removeMessages(baku.threadId, messages.map((m) => m.id), [...new Set(messages.flatMap((m) => m.turnId ?? []))]);
    bus.publish({ type: "messages.removed", threadId: baku.threadId, fromMessageId: messages[0]!.id });
    bus.publish({ type: "thread.updated", thread: store.updateThread(baku.threadId, { providerSessionId: null, sessions: null, status: "idle" }) });
    await this.erase(this.attachmentsDir(baku));
  }

  private async stopTurn({ threadId }: Baku) {
    const { turns } = this.deps;
    do {
      turns.clearQueue(threadId);
      turns.interrupt(threadId);
      await turns.waitForIdle(threadId);
      // What comes after a turn only starts now.
      await new Promise((next) => setImmediate(next));
      // A routine or another Baku may have written while it was stopping.
    } while (turns.isBusy(threadId));
  }

  brief(thread: Thread): string | null {
    const baku = thread.bakuId ? this.deps.data.get(thread.bakuId) : undefined;
    return baku ? buildBrief(baku, this.deps.data.notes(baku.id), this.deps.data.routines(baku.id)) : null;
  }

  /* Folders */

  private dir(bakuId: string) {
    return join(this.deps.dataDir, "bakus", bakuId);
  }

  filesDir(bakuId: string) {
    return join(this.dir(bakuId), "files");
  }

  private profileDir(bakuId: string) {
    return join(this.dir(bakuId), "profile");
  }

  private attachmentsDir({ threadId }: Baku) {
    return join(this.deps.dataDir, "attachments", threadId);
  }

  private get trash() {
    return join(this.deps.dataDir, "bakus", ".trash");
  }

  /** Moves a file or a folder away in one go, so that nothing opens it half deleted, then deletes it. */
  private async erase(path: string) {
    if (!existsSync(path)) return;
    const gone = join(this.trash, nanoid(10));
    mkdirSync(this.trash, { recursive: true });
    for (let left = ERASE_TRIES; ; left--) {
      try {
        renameSync(path, gone);
        break;
      } catch (err) {
        // The browser may still hold a file for an instant after it closed (Windows).
        if (!left) throw err;
        await wait(200);
      }
    }
    await rm(gone, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }

  /* State */

  private liveOf(bakuId: string): Live {
    let live = this.live.get(bakuId);
    if (!live) {
      live = { browser: null, opening: null, erasing: null, window: null, holder: "baku", watchers: 0, usedAt: 0, shotAt: null, said: undefined, queue: Promise.resolve() };
      this.live.set(bakuId, live);
    }
    return live;
  }

  state(bakuId: string): BakuState {
    const live = this.liveOf(bakuId);
    if (live.said === undefined) {
      const baku = this.deps.data.get(bakuId);
      live.said = baku ? lastWords(this.deps.store.listMessages(baku.threadId)) : null;
    }
    return {
      bakuId,
      browser: live.window ? "signin" : live.browser ? "on" : live.opening ? "starting" : "off",
      holder: live.holder,
      tabs: live.browser?.list() ?? [],
      activeTab: live.browser?.activeTab ?? null,
      dialog: live.browser?.dialog ?? null,
      shotAt: live.shotAt ?? (existsSync(this.shotFile(bakuId)) ? 0 : null),
      nextRunAt: this.enabled ? this.deps.data.nextRunAt(bakuId) : null,
      said: live.said,
    };
  }

  private publishState(bakuId: string) {
    if (this.deps.data.get(bakuId)) this.deps.bus.publish({ type: "baku.state", state: this.state(bakuId) });
  }

  private shotFile(bakuId: string) {
    return join(this.dir(bakuId), "screen.jpg");
  }

  shot(bakuId: string): string | null {
    this.require(bakuId);
    const file = this.shotFile(bakuId);
    return existsSync(file) ? `data:image/jpeg;base64,${readFileSync(file).toString("base64")}` : null;
  }

  /** Keeps a picture of the screen for the list of Bakus. */
  private async capture(bakuId: string) {
    const live = this.liveOf(bakuId);
    const { browser } = live;
    if (!browser || browser.dialog || browser.url === "about:blank") return;
    const picture = await browser.screenshot(SHOT_QUALITY);
    if (live.browser !== browser) return;
    writeFileSync(this.shotFile(bakuId), Buffer.from(picture, "base64"));
    live.shotAt = Date.now();
    this.publishState(bakuId);
  }

  /* Browser */

  /** `restore`: back to the page it was on when it last closed. */
  private open(bakuId: string, restore: boolean): Promise<BakuBrowser> {
    const live = this.liveOf(bakuId);
    if (live.browser) return Promise.resolve(live.browser);
    live.opening ??= this.launch(bakuId, live, restore).finally(() => {
      live.opening = null;
      this.publishState(bakuId);
    });
    this.publishState(bakuId);
    return live.opening;
  }

  private async launch(bakuId: string, live: Live, restore: boolean): Promise<BakuBrowser> {
    const { data, bus, remote } = this.deps;
    const baku = this.require(bakuId);
    const app = findBrowser();
    if (!app) throw new BrowserError("No browser on this machine: install Google Chrome, Microsoft Edge or Chromium.");
    await live.erasing?.catch(() => {});
    await this.makeRoom();
    const downloads = join(this.filesDir(bakuId), "downloads");
    mkdirSync(downloads, { recursive: true });
    let browser: BakuBrowser | null = null;
    browser = await BakuBrowser.open({
      app,
      profile: this.profileDir(bakuId),
      downloads,
      windowed: baku.windowed,
      ...(remote ? { guard: isPublic } : {}),
      hooks: {
        changed: () => this.publishState(bakuId),
        frame: (picture) => bus.publish({ type: "baku.frame", bakuId, data: picture }),
        pointer: (x, y, click) => bus.publish({ type: "baku.pointer", bakuId, x, y, click }),
        closed: () => {
          if (!browser || live.browser !== browser) return;
          // Closed by Yume, by the user or by a crash: it comes back to the same page.
          if (browser.url !== "about:blank") data.setLastUrl(bakuId, browser.url);
          live.browser = null;
          live.holder = "baku";
          this.publishState(bakuId);
        },
      },
    });
    live.browser = browser;
    live.usedAt = Date.now();
    if (live.watchers) await browser.watch(true);
    const last = restore ? data.lastUrl(bakuId) : null;
    if (last) await browser.goto(last).catch(() => {});
    return browser;
  }

  /** What a reference the Baku read points to. */
  nameOf(bakuId: string, ref: string): string {
    return this.live.get(bakuId)?.browser?.nameOf(ref) ?? "";
  }

  private async makeRoom() {
    const open = [...this.live].filter(([, l]) => l.browser);
    if (open.length < MAX_OPEN) return;
    const idle = open.filter(([id]) => !this.inUse(id)).sort(([, a], [, b]) => a.usedAt - b.usedAt)[0];
    if (idle) await this.sleep(idle[0]);
  }

  private inUse(bakuId: string): boolean {
    const live = this.liveOf(bakuId);
    const baku = this.deps.data.get(bakuId);
    return live.holder === "user" || live.watchers > 0 || Boolean(baku && this.deps.turns.isRunning(baku.threadId));
  }

  /** The user closes the browser: whatever the Baku was doing in it stops. */
  async rest(bakuId: string): Promise<void> {
    await this.stopTurn(this.require(bakuId));
    await this.sleep(bakuId);
  }

  /** Closes the browser, cookies saved. */
  async sleep(bakuId: string): Promise<void> {
    const live = this.liveOf(bakuId);
    await live.opening?.catch(() => {});
    const { browser } = live;
    await browser?.close();
  }

  private async closeEverything(bakuId: string) {
    const live = this.liveOf(bakuId);
    if (live.window) {
      const { window } = live;
      window.close();
      await window.closed;
    }
    await this.sleep(bakuId);
  }

  private async sleepAll() {
    await Promise.all(
      [...this.live.keys()].map(async (id) => {
        const baku = this.deps.data.get(id);
        if (baku) await this.stopTurn(baku);
        await this.closeEverything(id);
      }),
    );
  }

  /**
   * Runs one action of the Baku in its browser: after the previous ones, and once the user has given
   * the mouse back. `restore`: the action is about the page it was on, not a new address.
   */
  act<T>(bakuId: string, turnId: string | undefined, work: (browser: BakuBrowser) => Promise<T>, restore = true): Promise<T> {
    const live = this.liveOf(bakuId);
    const run = async () => {
      await this.waitForHands(bakuId, turnId);
      const browser = await this.open(bakuId, restore);
      live.usedAt = Date.now();
      try {
        return await work(browser);
      } finally {
        live.usedAt = Date.now();
        void this.capture(bakuId).catch(() => {});
      }
    };
    const result = live.queue.then(run, run);
    live.queue = result.catch(() => {});
    return result;
  }

  /** Returns once the Baku has the mouse. Refuses what is left of a turn that was stopped, even when another one started. */
  async waitForHands(bakuId: string, turnId: string | undefined) {
    const live = this.liveOf(bakuId);
    const { threadId } = this.require(bakuId);
    for (;;) {
      if (!this.deps.turns.goesOn(threadId, turnId)) throw new BrowserError("Stopped");
      if (live.holder !== "user" && !live.window) return;
      await wait(250);
    }
  }

  /* The user at the browser */

  /** Also called with `false` when a client leaves, possibly after the Baku was deleted. */
  async watch(bakuId: string, on: boolean): Promise<BakuState> {
    if (on) this.require(bakuId);
    const live = this.liveOf(bakuId);
    live.watchers = Math.max(0, live.watchers + (on ? 1 : -1));
    live.usedAt = Date.now();
    await live.browser?.watch(live.watchers > 0);
    return this.state(bakuId);
  }

  async hold(bakuId: string, holder: "baku" | "user"): Promise<BakuState> {
    this.require(bakuId);
    const live = this.liveOf(bakuId);
    if (holder === "baku") this.handBack(bakuId);
    else {
      if (live.window) throw new RpcError("conflict", "Close the sign-in window first");
      live.holder = "user";
      live.usedAt = Date.now();
      this.publishState(bakuId);
      try {
        await this.open(bakuId, true);
      } catch (err) {
        this.handBack(bakuId);
        throw refusal(err);
      }
    }
    return this.state(bakuId);
  }

  /** The mouse goes back to the Baku: the user is done, or wrote to it. */
  handBack(bakuId: string) {
    const live = this.liveOf(bakuId);
    if (live.holder !== "user") return;
    live.holder = "baku";
    live.usedAt = Date.now();
    void this.capture(bakuId).catch(() => {});
    this.publishState(bakuId);
  }

  /** The user's own actions: while they hold the mouse, or while the Baku is not using it. */
  private async byUser(bakuId: string, work: (browser: BakuBrowser) => Promise<void>, restore = true) {
    const { threadId } = this.require(bakuId);
    const live = this.liveOf(bakuId);
    if (live.window) throw new RpcError("conflict", "Close the sign-in window first");
    if (live.holder !== "user" && this.deps.turns.isRunning(threadId)) throw new RpcError("conflict", "Take control first");
    try {
      const browser = await this.open(bakuId, restore);
      live.usedAt = Date.now();
      await work(browser);
    } catch (err) {
      throw refusal(err);
    }
  }

  async input(bakuId: string, input: BakuInput) {
    const live = this.liveOf(bakuId);
    // Late events of a mouse that was just given back.
    if (live.holder !== "user" || !live.browser) return;
    live.usedAt = Date.now();
    await live.browser.input(input);
  }

  go(bakuId: string, to: "back" | "forward" | "reload" | { url: string }) {
    return this.byUser(bakuId, (b) => (typeof to === "string" ? b.move(to) : b.goto(to.url)), typeof to === "string");
  }

  tab(bakuId: string, tabId: string, action: "show" | "close") {
    return this.byUser(bakuId, (b) => (action === "show" ? b.show(tabId) : b.closeTab(tabId)));
  }

  dialog(bakuId: string, accept: boolean, text?: string) {
    return this.byUser(bakuId, (b) => b.answerDialog(accept, text));
  }

  /** Closes the Baku's browser and opens its profile as an ordinary window, until the user closes it. */
  async signIn(bakuId: string, open: boolean, url?: string): Promise<BakuState> {
    this.require(bakuId);
    if (this.deps.remote) throw new RpcError("bad_request", "No window on a remote machine");
    const live = this.liveOf(bakuId);
    if (!open) {
      live.window?.close();
      return this.state(bakuId);
    }
    if (live.window) return this.state(bakuId);
    const app = findBrowser();
    if (!app) throw new RpcError("bad_request", "No browser on this machine");
    const here = live.browser?.url;
    let cancelled = false;
    const opened = this.sleep(bakuId).then(() => {
      if (cancelled) return null;
      const target = url ?? (here && here !== "about:blank" ? here : this.deps.data.lastUrl(bakuId)) ?? "about:blank";
      mkdirSync(this.profileDir(bakuId), { recursive: true });
      return openOrdinaryWindow(app, this.profileDir(bakuId), target);
    });
    // Known at once: nothing may open the Baku's own browser on this profile meanwhile.
    const closed = opened.then((window) => window?.closed).catch(() => {});
    const close = () => {
      cancelled = true;
      opened.then((window) => window?.close()).catch(() => {});
    };
    live.window = { closed, close };
    live.holder = "baku";
    void closed.then(() => {
      live.window = null;
      live.usedAt = Date.now();
      this.publishState(bakuId);
    });
    this.publishState(bakuId);
    await opened;
    return this.state(bakuId);
  }

  async forgetSites(bakuId: string) {
    const baku = this.require(bakuId);
    const live = this.liveOf(bakuId);
    await this.stopTurn(baku);
    await this.closeEverything(bakuId);
    live.erasing = this.erase(this.profileDir(bakuId)).then(() => this.erase(this.shotFile(bakuId)));
    try {
      await live.erasing;
    } catch {
      throw new RpcError("conflict", "Its browser still holds these files. Try again in a moment.");
    } finally {
      live.erasing = null;
    }
    for (const scope of this.allowed(bakuId)) this.disallow(bakuId, scope);
    live.shotAt = null;
    this.deps.data.setLastUrl(bakuId, null);
    this.publishState(bakuId);
  }

  /** What it may do without asking, site by site. */
  allowed(bakuId: string): BakuAllowed[] {
    return this.deps.turns.allowedTools(this.require(bakuId).threadId).flatMap((name) => {
      const [, kind, site] = /^baku:(\w+)@(.+)$/.exec(name) ?? [];
      return kind && site ? { kind: kind as BakuAllowed["kind"], site } : [];
    });
  }

  disallow(bakuId: string, { kind, site }: BakuAllowed): BakuAllowed[] {
    this.deps.turns.disallowTool(this.require(bakuId).threadId, `baku:${kind}@${site}`);
    return this.allowed(bakuId);
  }

  /* Notes */

  notes(bakuId: string): BakuNote[] {
    this.require(bakuId);
    return this.deps.data.notes(bakuId);
  }

  saveNote(bakuId: string, text: string, noteId?: string): BakuNote {
    this.require(bakuId);
    const note = noteId ? this.deps.data.editNote(bakuId, noteId, text) : this.deps.data.addNote(bakuId, text);
    if (!note) throw new RpcError("not_found", "Note not found");
    this.publishNotes(bakuId);
    return note;
  }

  deleteNote(bakuId: string, noteId: string) {
    this.require(bakuId);
    if (!this.deps.data.deleteNote(bakuId, noteId)) throw new RpcError("not_found", "Note not found");
    this.publishNotes(bakuId);
  }

  private publishNotes(bakuId: string) {
    this.deps.bus.publish({ type: "baku.notes", bakuId, notes: this.deps.data.notes(bakuId) });
  }

  /* Routines */

  routines(bakuId: string): BakuRoutine[] {
    this.require(bakuId);
    return this.deps.data.routines(bakuId);
  }

  saveRoutine(bakuId: string, input: RoutineInput, routineId?: string): BakuRoutine {
    this.require(bakuId);
    const { data } = this.deps;
    const now = Date.now();
    const nextAt = input.enabled ? nextRun(input.trigger, now) : null;
    if (input.enabled && nextAt === null) throw new RpcError("bad_request", "This time is already past");
    let id = routineId;
    if (id) {
      const before = data.routine(bakuId, id);
      if (!before) throw new RpcError("not_found", "Routine not found");
      // Another page to watch: what was read on the first one says nothing about it.
      const samePage = before.trigger.kind === "watch" && input.trigger.kind === "watch" && before.trigger.url === input.trigger.url;
      data.updateRoutine(id, { ...input, nextAt, ...(samePage ? {} : { seen: null }) });
    } else {
      id = newId("rtn");
      data.insertRoutine({ id, bakuId, ...input, nextAt, lastAt: null, lastOutcome: null, createdAt: now });
    }
    this.publishRoutines(bakuId);
    // The first look at a watched page is only for reference: no reason to wait for it.
    if (input.enabled && input.trigger.kind === "watch") void this.run(bakuId, id);
    return data.routines(bakuId).find((r) => r.id === id)!;
  }

  deleteRoutine(bakuId: string, routineId: string) {
    this.require(bakuId);
    if (!this.deps.data.deleteRoutine(bakuId, routineId)) throw new RpcError("not_found", "Routine not found");
    this.publishRoutines(bakuId);
  }

  private publishRoutines(bakuId: string) {
    this.deps.bus.publish({ type: "baku.routines", bakuId, routines: this.deps.data.routines(bakuId) });
    this.publishState(bakuId);
  }

  async runRoutine(bakuId: string, routineId: string) {
    this.require(bakuId);
    if (!this.enabled) throw new RpcError("bad_request", "Turn on Bakus in Settings first");
    if (!this.deps.data.routine(bakuId, routineId)) throw new RpcError("not_found", "Routine not found");
    this.handBack(bakuId);
    await this.run(bakuId, routineId, true);
  }

  /** Runs what is due, takes back a mouse left behind, and closes the browsers nobody uses. */
  private async tick() {
    if (this.ticking || !this.enabled) return;
    this.ticking = true;
    try {
      const now = Date.now();
      for (const routine of this.deps.data.dueRoutines(now)) {
        const { holder, usedAt } = this.liveOf(routine.bakuId);
        // It would take the mouse out of the user's hands: it waits until they are done, or gone.
        if (holder === "user" && now - usedAt < IDLE_MS) continue;
        this.handBack(routine.bakuId);
        const late = now - routine.nextAt! > LATE_MS;
        const nextAt = nextRun(routine.trigger, now);
        // Rescheduled first: a run that fails or takes long never starts twice.
        this.deps.data.updateRoutine(routine.id, { nextAt, ...(nextAt === null ? { enabled: false } : {}), ...(late ? { lastOutcome: "missed" } : {}) });
        if (late) this.publishRoutines(routine.bakuId);
        else await this.run(routine.bakuId, routine.id);
      }
      for (const [id, live] of this.live) {
        if (now - live.usedAt < IDLE_MS) continue;
        // The window it was taken in was closed.
        if (live.holder === "user" && !live.watchers) this.handBack(id);
        if (live.browser && !this.inUse(id)) await this.sleep(id);
      }
    } catch (err) {
      console.error("[baku] routines", err);
    } finally {
      this.ticking = false;
    }
  }

  /** `asked`: the user pressed "Run now", so a watched page wakes the Baku even if it did not change. */
  private async run(bakuId: string, routineId: string, asked = false) {
    const { data, turns } = this.deps;
    const routine = data.routine(bakuId, routineId);
    const baku = data.get(bakuId);
    if (!routine || !baku) return;
    let outcome = "ran";
    try {
      const news = routine.trigger.kind === "watch" ? await this.look(bakuId, routine.id, routine.trigger.url, routine.seen) : "";
      if (news === null && !asked) outcome = "unchanged";
      else if (turns.queue(baku.threadId).length) outcome = "busy";
      else {
        const text = [routine.prompt, routine.trigger.kind === "watch" ? `${routine.trigger.url}\n${news ?? "(no change since last time)"}` : ""].filter(Boolean).join("\n\n");
        turns.submit(baku.threadId, text, [], "queue", { origin: { by: "routine", name: routine.title } });
      }
    } catch (err) {
      outcome = err instanceof Error ? err.message : String(err);
    }
    data.updateRoutine(routineId, { lastAt: Date.now(), lastOutcome: outcome });
    this.publishRoutines(bakuId);
  }

  /** Reads a watched page in a tab of its own. Null: as last time, or read for the first time. */
  private async look(bakuId: string, routineId: string, url: string, seen: string | null): Promise<string | null> {
    if (this.liveOf(bakuId).window) throw new BrowserError("The user is signing in");
    const lines = await (await this.open(bakuId, true)).peek(url);
    this.liveOf(bakuId).usedAt = Date.now();
    if (!lines.length) throw new BrowserError("The page is empty");
    this.deps.data.updateRoutine(routineId, { seen: JSON.stringify(lines) });
    const change = seen === null ? null : comparePages(JSON.parse(seen) as string[], lines);
    return change && describeChange(change);
  }

  /* Between Bakus */

  /** Gives a message to another Baku and waits for its answer. */
  async ask(from: Baku, name: string, message: string, timeoutMs: number): Promise<string> {
    const { data, turns } = this.deps;
    const others = data.list().filter((b) => b.id !== from.id);
    const to = others.find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
    if (!to) throw new BrowserError(`No Baku named ${name}. The others are: ${others.map((b) => b.name).join(", ") || "none"}.`);
    if (this.awaits(to.id, from.id)) throw new BrowserError(`${to.name} is already waiting for you: answer first.`);
    const pair = { from: from.id, to: to.id };
    this.asking.push(pair);
    try {
      const askedAt = Date.now();
      const sent = turns.submit(to.threadId, message, [], "queue", { origin: { by: "baku", name: from.name } });
      const deadline = askedAt + timeoutMs;
      const over = async (waiting: () => boolean) => {
        while (waiting()) {
          if (!turns.isRunning(from.threadId)) throw new BrowserError("Stopped");
          if (Date.now() > deadline) return false;
          await wait(300);
        }
        return true;
      };
      const late = `${to.name} is still working on it. Its answer will be in its own conversation.`;
      const queued = "queueId" in sent ? sent.queueId : null;
      if (!(await over(() => turns.queue(to.threadId).some((m) => m.id === queued)))) return late;
      const messages = () => this.deps.store.listMessages(to.threadId);
      // Other messages may be answered before and after this one: only its own turn counts.
      const turnId = "turnId" in sent ? sent.turnId : messages().findLast((m) => m.role === "user" && m.createdAt >= askedAt && m.parts.some((p) => p.kind === "text" && p.text === message))?.turnId;
      const silent = `${to.name} did not answer.`;
      // Taken out of the queue before its turn came.
      if (!turnId) return silent;
      if (!(await over(() => turns.current(to.threadId)?.turnId === turnId))) return late;
      return wordsOf(messages().filter((m) => m.turnId === turnId)) || silent;
    } finally {
      this.asking = this.asking.filter((p) => p !== pair);
    }
  }

  /** Whether this Baku waits for the other one, directly or through others. */
  private awaits(bakuId: string, otherId: string): boolean {
    return this.asking.some(({ from, to }) => from === bakuId && (to === otherId || this.awaits(to, otherId)));
  }
}
