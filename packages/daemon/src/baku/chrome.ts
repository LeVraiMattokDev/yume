import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { killTree, resolveCommand } from "../providers/process.ts";

type Json = Record<string, any>;

export interface CdpEvent {
  method: string;
  params: Json;
  /** Page or frame the event comes from; absent for the browser itself. */
  sessionId?: string;
}

/** Browsers a Baku can use, in order of preference. All of them speak the DevTools protocol. */
const KNOWN: { label: string; windows: string[]; mac: string; linux: string[] }[] = [
  { label: "Google Chrome", windows: ["Google\\Chrome\\Application\\chrome.exe"], mac: "Google Chrome", linux: ["google-chrome-stable", "google-chrome"] },
  { label: "Microsoft Edge", windows: ["Microsoft\\Edge\\Application\\msedge.exe"], mac: "Microsoft Edge", linux: ["microsoft-edge-stable", "microsoft-edge"] },
  { label: "Chromium", windows: ["Chromium\\Application\\chrome.exe"], mac: "Chromium", linux: ["chromium", "chromium-browser"] },
  { label: "Brave", windows: ["BraveSoftware\\Brave-Browser\\Application\\brave.exe"], mac: "Brave Browser", linux: ["brave-browser", "brave"] },
];

export interface BrowserApp {
  label: string;
  path: string;
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

const BROWSER_CACHE_HIT_MS = 30_000;
const BROWSER_CACHE_MISS_MS = 5_000;

let browserCache: { key: string; value: BrowserApp | null; expiresAt: number } | undefined;

export function clearBrowserCache(): void {
  browserCache = undefined;
}

function browserCacheKey(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  return [
    platform,
    env.CHROMIUM_PATH ?? "",
    env.YUME_BROWSER_BIN ?? "",
    env.ProgramFiles ?? "",
    env["ProgramFiles(x86)"] ?? "",
    env.LOCALAPPDATA ?? "",
    env.PATH ?? "",
  ].join("\0");
}

function detectBrowser(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): BrowserApp | null {
  if (env.YUME_BROWSER_BIN) return isFile(env.YUME_BROWSER_BIN) ? { label: "Browser", path: env.YUME_BROWSER_BIN } : null;
  for (const { label, windows, mac, linux } of KNOWN) {
    const candidates =
      platform === "win32"
        ? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].flatMap((root) => (root ? windows.map((w) => join(root, w)) : []))
        : platform === "darwin"
          ? ["/Applications", join(homedir(), "Applications")].map((root) => join(root, `${mac}.app`, "Contents", "MacOS", mac))
          : linux.map((name) => resolveCommand(name, env) ?? "");
    const path = candidates.find((c) => c && isFile(c));
    if (path) return { label, path };
  }
  return null;
}

/** The browser installed on this machine, or the one named by YUME_BROWSER_BIN. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env, platform = process.platform): BrowserApp | null {
  const key = browserCacheKey(env, platform);
  const now = Date.now();
  if (browserCache && browserCache.key === key && now < browserCache.expiresAt) {
    return browserCache.value ? { ...browserCache.value } : null;
  }
  const value = detectBrowser(env, platform);
  browserCache = { key, value, expiresAt: now + (value ? BROWSER_CACHE_HIT_MS : BROWSER_CACHE_MISS_MS) };
  return value ? { ...value } : null;
}

/**
 * Same for the driven browser and for the ordinary window the user signs in with: cookies written
 * by one must be readable by the other (the system keychain is left out of it on macOS and Linux).
 */
const profileArgs = (profile: string) => [
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-sync",
  "--hide-crash-restore-bubble",
  "--password-store=basic",
  "--use-mock-keychain",
];

const CLOSE_GRACE_MS = 4000;
/** Answers take milliseconds, but a page stuck in a loop never gives one. */
const ANSWER_MS = 30_000;

/**
 * A browser driven over the DevTools protocol, through a pipe: no port is opened, so nothing else
 * on the machine or on the web can reach it. It closes by itself when the daemon goes away.
 */
export class Chrome {
  private nextId = 0;
  private readonly waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buffer: Buffer[] = [];
  private gone = false;
  readonly closed: Promise<void>;

  private constructor(
    private readonly child: ChildProcess,
    private readonly input: Writable,
    output: Readable,
    private readonly onEvent: (event: CdpEvent) => void,
  ) {
    output.on("data", (chunk: Buffer) => this.read(chunk));
    // A write racing with the end of the browser: the pending calls are rejected below.
    input.on("error", () => {});
    this.closed = new Promise((resolve) => {
      const end = () => {
        if (this.gone) return;
        this.gone = true;
        for (const id of this.waiting.keys()) this.take(id)!.reject(new Error("The browser closed"));
        resolve();
      };
      child.once("exit", end);
      child.once("error", end);
    });
  }

  static async launch(opts: { app: BrowserApp; profile: string; windowed: boolean; width: number; height: number; args?: string[]; onEvent: (event: CdpEvent) => void }): Promise<Chrome> {
    const args = [
      "--remote-debugging-pipe",
      ...profileArgs(opts.profile),
      "--disable-features=Translate,MediaRouter,DialMediaRouteProvider",
      // Three processes and some 65 MB less for each Baku.
      "--disable-component-extensions-with-background-pages",
      // Pages keep running behind another window: the Baku works while the user does something else.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      `--window-size=${opts.width},${opts.height}`,
      ...(opts.windowed ? [] : ["--headless=new", "--mute-audio"]),
      ...(opts.args ?? []),
      "about:blank",
    ];
    // Linux may first write the whole memory of a page that crashed to disk: slow, and full of what the user had on it.
    const [command, argv] = process.platform === "linux" ? ["/bin/sh", ["-c", 'ulimit -c 0; exec "$0" "$@"', opts.app.path, ...args]] : [opts.app.path, args];
    // Descriptors 3 and 4 are the DevTools pipe.
    const child = spawn(command, argv, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: !opts.windowed });
    const chrome = new Chrome(child, child.stdio[3] as Writable, child.stdio[4] as Readable, opts.onEvent);
    try {
      await chrome.send("Browser.getVersion");
    } catch (err) {
      killTree(child.pid, "SIGKILL");
      throw err;
    }
    return chrome;
  }

  send<T = Json>(method: string, params: Json = {}, sessionId?: string): Promise<T> {
    if (this.gone) return Promise.reject(new Error("The browser closed"));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.giveUp(id, sessionId), ANSWER_MS);
      this.waiting.set(id, { resolve, reject, timer });
      this.input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }

  private giveUp(id: number, sessionId: string | undefined) {
    const call = this.take(id);
    if (!sessionId) return call?.reject(new Error("The browser does not answer"));
    call?.reject(new Error("The page does not answer. Open it again, or go elsewhere."));
    // The one request a page takes in the middle of a loop: it could not be left otherwise.
    this.input.write(`${JSON.stringify({ id: ++this.nextId, method: "Runtime.terminateExecution", sessionId })}\0`);
  }

  private take(id: number) {
    const call = this.waiting.get(id);
    this.waiting.delete(id);
    clearTimeout(call?.timer);
    return call;
  }

  /** Messages are separated by a null byte. Chunks are joined once, at the end of a message: frames are large. */
  private read(chunk: Buffer) {
    let start = 0;
    for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
      this.buffer.push(chunk.subarray(start, end));
      const message = JSON.parse(Buffer.concat(this.buffer).toString("utf8")) as Json;
      this.buffer = [];
      start = end + 1;
      this.dispatch(message);
    }
    if (start < chunk.length) this.buffer.push(chunk.subarray(start));
  }

  private dispatch(message: Json) {
    if (message.id === undefined) return this.tell({ method: message.method, params: message.params ?? {}, sessionId: message.sessionId });
    const call = this.take(message.id);
    if (message.error) call?.reject(new Error(message.error.message));
    else call?.resolve(message.result ?? {});
  }

  /** Pages have a say in some events: one that is not as expected must not take the daemon down. */
  private tell(event: CdpEvent) {
    try {
      this.onEvent(event);
    } catch (err) {
      console.error(`[browser] ${event.method}`, err);
    }
  }

  /** Lets the browser write its cookies to disk, then makes sure it is gone. */
  async close(): Promise<void> {
    if (this.gone) return;
    this.send("Browser.close").catch(() => {});
    const timer = setTimeout(() => killTree(this.child.pid, "SIGKILL"), CLOSE_GRACE_MS);
    await this.closed;
    clearTimeout(timer);
  }
}

export interface OrdinaryWindow {
  closed: Promise<void>;
  close: () => void;
}

/** The same profile in an ordinary window, driven by nobody: many sites only accept a sign-in there. */
export function openOrdinaryWindow(app: BrowserApp, profile: string, url: string): OrdinaryWindow {
  const child = spawn(app.path, [...profileArgs(profile), "--new-window", url], { stdio: "ignore" });
  const closed = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  const close = () => {
    // Asked nicely first, so that the new cookies reach the disk.
    if (process.platform === "win32") spawn("taskkill.exe", ["/PID", String(child.pid)], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    else child.kill("SIGTERM");
    const timer = setTimeout(() => killTree(child.pid, "SIGKILL"), CLOSE_GRACE_MS);
    void closed.then(() => clearTimeout(timer));
  };
  return { closed, close };
}
