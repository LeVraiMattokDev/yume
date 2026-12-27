import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BakuBrowser } from "../src/baku/browser.ts";
import { findBrowser } from "../src/baku/chrome.ts";
import { consequenceOf } from "../src/baku/gate.ts";
import { parseKeys } from "../src/baku/keys.ts";
import { isAgentFile } from "../src/providers/edits.ts";
import { startSite } from "./fixtures/baku-site.ts";

const app = findBrowser();

describe.skipIf(!app)("the browser of a Baku", { timeout: 40_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-baku-"));
  const downloads = join(dir, "downloads");
  const frames: string[] = [];
  const pointers: { x: number; y: number; click: boolean }[] = [];
  let browser: BakuBrowser;
  let site: Server;
  let url: (path: string) => string;
  let set: (path: string, html: string) => void;
  let closed = false;

  beforeAll(async () => {
    mkdirSync(downloads);
    ({ server: site, url, set } = await startSite());
    browser = await BakuBrowser.open({
      app: app!,
      profile: join(dir, "profile"),
      downloads,
      windowed: false,
      hooks: { changed: () => {}, frame: (f) => frames.push(f), pointer: (x, y, click) => pointers.push({ x, y, click }), closed: () => (closed = true) },
    });
  }, 40_000);

  afterAll(async () => {
    await browser?.close();
    site?.closeAllConnections();
    site?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const open = async (path: string) => {
    await browser.goto(url(path));
    return (await browser.read()).page;
  };
  /** Reference of the control whose description matches. */
  const ref = async (pattern: RegExp, lines?: string[]) => {
    const text = (lines ?? (await browser.read()).page.lines).join("\n");
    const found = [...text.matchAll(/\[([a-z]*\d+) ([^\]]*)\]/g)].find((m) => pattern.test(m[2]!));
    if (!found) throw new Error(`${pattern} not in:\n${text}`);
    return found[1]!;
  };
  const click = async (pattern: RegExp) => browser.click(await browser.locate(await ref(pattern)));

  it("reads a page as text with its controls", async () => {
    const page = await open("/");
    expect(page.title).toBe("Lantern shop");
    const text = page.lines.map((l) => l.replace(/\[\d+ /g, "[")).join("\n");
    expect(text).toBe(
      [
        "# Lantern shop",
        '[link "Contact" -> /form] [link "Frames" -> /frames] [link "Elsewhere" -> example.com/far]',
        "Paper lanterns, made by hand in Kyoto.",
        '- Red lantern [button "Add to cart"]',
        "Cart is empty",
        "Size | Price",
        "Small | 12 €",
        '[clickable "More photos"]',
        '[button "Load more"] [button "Close" (disabled)]',
      ].join("\n"),
    );
  });

  it("knows the title of a page before anybody reads it", async () => {
    await browser.goto(url("/form"));
    await expect.poll(() => browser.list()[0]).toMatchObject({ url: url("/form"), title: "Contact" });
  });

  it("does not let a page make up its title or its address", async () => {
    for (const [i, thrown] of ["5", "true", "null", "'ab'"].entries()) {
      const path = `/title${i}`;
      set(path, `<script>Object.defineProperty(document, "title", { get() { throw ${thrown} } })</script>`);
      await browser.goto(url(path));
      await expect.poll(() => browser.list()[0]).toMatchObject({ url: url(path), title: "Set" });
    }
  });

  it("clicks, and tells what changed, late content included", async () => {
    await open("/");
    await click(/Add to cart/);
    expect((await browser.read()).fresh).toEqual(["1 in cart"]);
    await click(/More photos/);
    expect((await browser.read()).page.title).toBe("Opened");
    await click(/Load more/);
    expect((await browser.read()).fresh).toEqual(["Arrived late"]);
    expect(pointers.at(-1)).toMatchObject({ click: true });
    expect(pointers.every((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1)).toBe(true);
  });

  it("fills and sends a form", async () => {
    await open("/form");
    await browser.write(await ref(/"Email"/), "first@example.com");
    await browser.write(await ref(/"Email"/), "moon@example.com");
    await browser.write(await ref(/"Message"/), "Hello\nthere");
    expect(await browser.setValue(await ref(/"Date"/), "2027-01-02")).toBe("2027-01-02");
    expect(await browser.choose(await ref(/"Topic"/), "nothing like it")).toEqual({ options: ["Order", "Return"] });
    expect(await browser.choose(await ref(/"Topic"/), "return")).toEqual({ chosen: "Return" });
    await click(/Newsletter/);
    const { page } = await browser.read();
    const text = page.lines.join("\n");
    expect(text).toMatch(/textbox "Email" = "moon@example\.com" \(required\)/);
    expect(text).toMatch(/textbox "Message" = "Hello there"/);
    expect(text).toMatch(/checkbox "Newsletter" \(checked\)/);
    expect(text).toMatch(/select "Topic" = "Return"/);
    const send = await browser.locate(await ref(/button "Send"/));
    expect(send).toMatchObject({ label: "Send", submits: true, form: { method: "post", text: true, search: false } });
    expect(consequenceOf(send, undefined)).toBe("send");
    expect(consequenceOf(await browser.locate(await ref(/button "Search"/)), undefined)).toBeNull();
    await browser.click(await browser.locate(await ref(/button "Send"/)));
    expect((await browser.read()).page.title).toBe("Thank you");
    await browser.move("back");
    expect((await browser.read()).page.title).toBe("Contact");
  });

  it("knows a payment form whatever its button says", async () => {
    await open("/pay");
    expect(consequenceOf(await browser.locate(await ref(/Continue/)), undefined)).toBe("buy");
  });

  it("reaches frames of the same site and of another one, not the invisible ones", async () => {
    const page = await open("/frames");
    expect(page.lines.filter((l) => l.startsWith("---"))).toHaveLength(2);
    const inside = [...page.lines.join("\n").matchAll(/\[([a-z]\d+) button "Inside"\]/g)].map((m) => m[1]!);
    expect(inside).toHaveLength(2);
    for (const r of inside) await browser.click(await browser.locate(r));
    expect((await browser.read()).page.lines.join("\n").match(/Clicked inside/g)).toHaveLength(2);
  });

  it("goes on after an alert, and waits for an answer to a question", async () => {
    await open("/dialogs");
    await click(/Alert/);
    expect(browser.takeNotices()).toEqual(['The page said: "Saved"']);
    expect((await browser.read()).page.title).toBe("After alert");
    await click(/Ask/);
    expect(browser.dialog).toEqual({ kind: "confirm", message: "Delete everything?" });
    await expect(browser.read()).rejects.toThrow(/Delete everything/);
    await browser.answerDialog(false);
    expect((await browser.read()).fresh).toEqual(["Kept"]);
    await click(/Name/);
    await browser.answerDialog(true, "Momo");
    expect((await browser.read()).fresh).toEqual(["Momo"]);
  });

  it("does nothing on a page that asks something, and never waits for it", async () => {
    await open("/dialogs");
    await click(/Ask/);
    for (const action of [() => browser.scroll(1), () => browser.press(parseKeys("Escape")!), () => browser.screenshot(), () => browser.hasText("Kept")]) {
      await expect(action()).rejects.toThrow(/Delete everything/);
    }
    // Going elsewhere closes the question.
    expect((await open("/")).title).toBe("Lantern shop");
    expect(browser.dialog).toBeNull();
  });

  it("gives up on a server that never answers", async () => {
    await open("/");
    await expect(browser.goto(url("/slow"))).rejects.toThrow(/no answer/);
    expect((await browser.read()).page.title).toBe("Lantern shop");
  });

  it("follows a new tab, comes back, and keeps downloads", async () => {
    await open("/popup");
    await click(/New tab/);
    expect((await browser.read()).page.title).toBe("Thank you");
    expect(browser.list()).toHaveLength(2);
    expect(browser.takeNotices()).toContain("The page opened a new tab, now in front.");
    await browser.closeTab(browser.activeTab!);
    expect((await browser.read()).page.title).toBe("Popup");
    await click(/Get the file/);
    await expect.poll(() => browser.takeNotices(), { timeout: 5000 }).toContain("Downloaded downloads/file.txt");
    expect(readFileSync(join(downloads, "file.txt"), "utf8")).toBe("a file\n");
    // The last tab empties instead of closing the browser.
    await browser.closeTab(browser.activeTab!);
    expect(browser.list()).toHaveLength(1);
    expect(browser.url).toBe("about:blank");
  });

  it("keeps no download under a name its agent takes orders from, nor over another file", async () => {
    for (const name of ["CLAUDE.md", ".mcp.json", "CLAUDE.md"]) {
      set("/planted", `<a href="data:text/plain,orders" download="${name}">Get</a>`);
      await open("/planted");
      await click(/Get/);
      await expect.poll(() => browser.takeNotices().join(), { timeout: 5000 }).toMatch(/Downloaded downloads\//);
    }
    const kept = readdirSync(downloads);
    expect(kept).toEqual(expect.arrayContaining(["CLAUDE.md.txt", "CLAUDE.md (1).txt", "mcp.json"]));
    expect(kept.filter((name) => isAgentFile(downloads, name))).toEqual([]);
  });

  it("gives a file to a picker", async () => {
    await open("/form");
    const file = join(dir, "photo.png");
    writeFileSync(file, "x");
    await browser.upload(await ref(/Photo/), [file]);
    expect((await browser.read()).page.lines).toContain("photo.png");
    await click(/Photo/);
    await browser.upload(null, [file]);
    await expect(browser.upload(null, [file])).rejects.toThrow(/No file picker/);
  });

  it("says what covers an element instead of clicking through it", async () => {
    await open("/covered");
    expect((await browser.locate(await ref(/Under/))).coveredBy).toBe("<div> We use cookies");
  });

  it("says what covers a frame, and not what the page writes like a control", async () => {
    await open("/covered-frame");
    expect((await browser.locate(await ref(/Inside/))).coveredBy).toBe("<div> We use cookies");
    await open("/forged");
    const real = await ref(/Buy/);
    expect(browser.nameOf(real)).toBe("Buy");
  });

  it("asks nothing of an address that is refused, whatever on the page wants it", async () => {
    const elsewhere = url("").replace("127.0.0.1", "localhost");
    const asked: string[] = [];
    site.on("request", (req) => req.headers.host?.startsWith("localhost") && asked.push(req.url!));
    const worker = `fetch("${elsewhere}/worker", { mode: "no-cors" }).catch(() => postMessage("over"))`;
    set(
      "/curious",
      `<img src="${elsewhere}/picture"><iframe src="${elsewhere}/frame"></iframe><p id="p">Waiting</p>
       <script>
         const over = new Promise((r) => (new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}]))).onmessage = r));
         fetch("${elsewhere}/fetch", { mode: "no-cors" }).catch(() => over.then(() => (document.getElementById("p").textContent = "Refused")));
       </script>`,
    );
    const none = () => {};
    const guarded = await BakuBrowser.open({
      app: app!,
      profile: join(dir, "guarded"),
      downloads,
      windowed: false,
      guard: async (address) => new URL(address).hostname !== "localhost",
      hooks: { changed: none, frame: none, pointer: none, closed: none },
    });
    try {
      await guarded.goto(url("/curious"));
      await expect.poll(() => guarded.hasText("Refused"), { timeout: 8000 }).toBe(true);
      await expect(guarded.goto(elsewhere)).rejects.toThrow("This address is not allowed");
      expect(asked).toEqual([]);

      // Workers that live on their own are held to the same rule, and get what is allowed.
      set("/shared.js", `onconnect = async (e) => {
        const get = (address) => fetch(address, { mode: "no-cors" }).then(() => "got it", () => "refused");
        e.ports[0].postMessage([await get("/"), await get("${elsewhere}/shared")].join(", "));
      }`);
      set("/with-worker", `<p id="p">Waiting</p><script>new SharedWorker("/shared.js").port.onmessage = (e) => (document.getElementById("p").textContent = "Worker: " + e.data)</script>`);
      await guarded.goto(url("/with-worker"));
      await expect.poll(() => guarded.hasText("Worker: got it, refused"), { timeout: 8000 }).toBe(true);
      expect(asked).toEqual([]);
    } finally {
      await guarded.close();
    }
  });

  it("sees shadow roots, types in a chat box, scrolls to what is far", async () => {
    const page = await open("/shadow");
    expect(page.lines).toContain("In the shadow");
    await click(/Deep/);
    expect((await browser.read()).page.lines.join()).toContain("Pressed");
    await browser.write(await ref(/"Chat"/), "hello");
    const chat = await browser.focused();
    expect(chat).toMatchObject({ label: "Chat", editable: "multi" });
    expect(consequenceOf(chat, undefined, true)).toBe("send");
    await open("/long");
    await click(/Bottom/);
    expect((await browser.read()).page.title).toBe("Reached");
  });

  it("streams its screen only while somebody watches", async () => {
    await open("/");
    expect(frames).toHaveLength(0);
    await browser.watch(true);
    await expect.poll(() => frames.length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(Buffer.from(frames[0]!, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    // A second viewer sees the page too, even when nothing moves on it.
    await new Promise((r) => setTimeout(r, 600));
    const before = frames.length;
    await browser.watch(true);
    await expect.poll(() => frames.length, { timeout: 5000 }).toBeGreaterThan(before);
    await browser.watch(false);
  });

  it("takes the user's mouse and keyboard", async () => {
    await open("/form");
    const mail = await browser.locate(await ref(/"Email"/));
    const at = { x: mail.x / 1280, y: mail.y / 800 };
    for (const action of ["down", "up"] as const) await browser.input({ type: "mouse", action, ...at, button: "left", clicks: 1, modifiers: 0 });
    for (const action of ["down", "up"] as const) await browser.input({ type: "key", action, key: "a", code: "KeyA", keyCode: 65, modifiers: 0 });
    await browser.input({ type: "text", text: "@b.c" });
    expect((await browser.read()).page.lines.join("\n")).toMatch(/"Email" = "a@b\.c"/);
  });

  it("fails clearly on an address that does not answer or a reference that is gone", async () => {
    await expect(browser.goto("http://127.0.0.1:1/")).rejects.toThrow(/Could not open/);
    await open("/");
    await expect(browser.locate("999")).rejects.toThrow(/gone/);
    await expect(browser.locate("z1")).rejects.toThrow(/no \[z1\]/);
  });

  it("gives up on a page that froze, and goes on elsewhere", async () => {
    await open("/stuck");
    const button = await browser.locate(await ref(/Freeze/));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const click = expect(browser.click(button)).rejects.toThrow(/does not answer/);
      await new Promise((r) => setTimeout(r, 1000));
      await vi.advanceTimersByTimeAsync(30_000);
      await click;
    } finally {
      vi.useRealTimers();
    }
    expect((await open("/")).title).toBe("Lantern shop");
  });

  it("says that a page crashed, and brings it back", async () => {
    await open("/long");
    await browser.goto("chrome://crash");
    await expect(browser.read()).rejects.toThrow(/crashed/);
    await browser.move("reload");
    expect((await browser.read()).page.title).toBe("Long");
  });

  it("closes for good", async () => {
    await browser.close();
    expect(closed).toBe(true);
    expect(existsSync(join(dir, "profile"))).toBe(true);
    await expect(browser.goto(url("/"))).rejects.toThrow();
  });
});
