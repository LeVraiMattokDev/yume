import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Baku, DaemonEvent, MessagePart } from "@yume/protocol";
import { findBrowser } from "../src/baku/chrome.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { Trash } from "../src/trash.ts";
import { startSite } from "./fixtures/baku-site.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

type Tool = Extract<MessagePart, { kind: "tool" }>;
type Approval = Extract<MessagePart, { kind: "approval" }>;

const LOOK = { coat: "indigo", mark: "moon" } as const;
const step = (tool: string, args: Record<string, unknown> = {}) => `${tool} ${JSON.stringify(args)}`;

describe.skipIf(!findBrowser())("Bakus", { timeout: 60_000 }, () => {
  let daemon: TestDaemon;
  let client: Awaited<ReturnType<TestDaemon["connect"]>>;
  let site: Server;
  let url: (path: string) => string;
  let set: (path: string, html: string) => void;

  beforeAll(async () => {
    daemon = await startDaemon();
    client = await daemon.connect();
    ({ server: site, url, set } = await startSite());
    await client.call("settings.update", { bakus: true });
  }, 60_000);

  afterAll(async () => {
    client?.ws.close();
    await daemon?.stop();
    site?.closeAllConnections();
    site?.close();
  }, 30_000);

  const newBaku = (name: string, more: Partial<{ job: string; trust: Baku["trust"]; providerId: string; model: string }> = {}) =>
    client.call("bakus.create", { name, look: LOOK, job: "", trust: "careful", providerId: "mock", model: "cloud", ...more });
  const messages = (baku: Baku) => client.call("threads.messages", { threadId: baku.threadId });
  const parts = async (baku: Baku) => (await messages(baku)).flatMap((m) => m.parts);
  const tools = async (baku: Baku) => (await parts(baku)).filter((p): p is Tool => p.kind === "tool");
  const idle = (baku: Baku) => until("idle", () => !daemon.turns.isBusy(baku.threadId));
  const send = (baku: Baku, ...lines: string[]) => client.call("threads.send", { threadId: baku.threadId, text: lines.join("\n") });
  const play = async (baku: Baku, ...lines: string[]) => {
    await send(baku, ...lines);
    await idle(baku);
    return tools(baku);
  };
  const asked = (baku: Baku) => until("a question", () => daemon.turns.listApprovals(baku.threadId)[0]);
  const answer = (baku: Baku, requestId: string, decision: "allow" | "deny", remember = false) =>
    client.call("approvals.respond", { threadId: baku.threadId, requestId, decision, remember });
  const eventsOf = <T extends DaemonEvent["type"]>(type: T) => client.events.filter((e): e is Extract<DaemonEvent, { type: T }> => e.type === type);

  describe("one that browses", () => {
    let baku: Baku;
    beforeAll(async () => {
      baku = await newBaku("Kumo", { job: "Finds lanterns" });
    });
    beforeEach(() => client.call("bakus.clear", { bakuId: baku.id }));

    it("opens, reads and clicks, with titles that say what it does", async () => {
      const done = await play(baku, step("open", { url: url("/") }), step("click", { ref: "@Add to cart" }), "say It is in the cart.");
      expect(done.map((t) => [t.title, t.status])).toEqual([
        [`Open · ${new URL(url("/")).host}`, "done"],
        ["Click · Add to cart", "done"],
      ]);
      expect(done[0]!.output).toMatch(/^Lantern shop\nhttp/);
      expect(done[1]!.output).toMatch(/Clicked button "Add to cart"\n\nNow on the page:\n1 in cart/);
      expect((await parts(baku)).at(-1)).toMatchObject({ kind: "text", text: "It is in the cart." });
      const state = daemon.bakus.state(baku.id);
      expect(state).toMatchObject({ browser: "on", holder: "baku", tabs: [{ title: "Lantern shop" }] });
      await until("a picture", () => daemon.bakus.state(baku.id).shotAt);
      expect((await client.call("bakus.shot", { bakuId: baku.id })).image).toMatch(/^data:image\/jpeg;base64,/);
    });

    it("asks before it sends something, and does not when told no", async () => {
      const fill = [step("open", { url: url("/form") }), step("type", { ref: "@Email", text: "momo@example.com" }), step("type", { ref: "@Message", text: "Hello" }), step("click", { ref: "@Send" })];
      await send(baku, ...fill);
      const first = await asked(baku);
      expect(first.title).toBe("Send · Send");
      expect(first.input).toMatchObject({ kind: "send", site: new URL(url("/")).host, page: url("/form") });
      await answer(baku, first.requestId, "deny");
      await idle(baku);
      const refused = (await tools(baku)).at(-1)!;
      expect(refused.status).toBe("error");
      expect(refused.output).toMatch(/did not allow/);
      expect(daemon.bakus.state(baku.id).tabs[0]!.url).toBe(url("/form"));

      // Allowed for the whole site: the second time goes through on its own.
      await send(baku, ...fill);
      await answer(baku, (await asked(baku)).requestId, "allow", true);
      await idle(baku);
      expect((await tools(baku)).at(-1)!.output).toMatch(/Thank you/);
      const again = await play(baku, ...fill);
      expect(again.at(-1)!.output).toMatch(/Thank you/);
      expect((await parts(baku)).filter((p): p is Approval => p.kind === "approval").map((p) => p.status)).toEqual(["denied", "allowed"]);

      // Until the user takes it back.
      const [scope, ...others] = await client.call("bakus.allowed", { bakuId: baku.id });
      expect([scope, others]).toEqual([{ kind: "send", site: new URL(url("/")).host }, []]);
      expect(await client.call("bakus.disallow", { bakuId: baku.id, ...scope! })).toEqual([]);
      await send(baku, ...fill);
      await answer(baku, (await asked(baku)).requestId, "deny");
      await idle(baku);
    });

    it("answers an agent that does not wait long, then goes on with the same call", async () => {
      const mock = daemon.providers.get("mock")! as { toolSeconds?: number };
      mock.toolSeconds = 1;
      try {
        const click = step("click", { ref: "@Send" });
        await send(baku, step("open", { url: url("/form") }), step("type", { ref: "@Email", text: "a@b.c" }), click, click, step("keep_waiting"), step("keep_waiting"), step("keep_waiting"));
        const { requestId } = await asked(baku);
        await vi.waitFor(async () => expect((await tools(baku))[3]?.output).toBeTruthy(), { timeout: 20_000 });
        expect(daemon.turns.listApprovals(baku.threadId)).toHaveLength(1);
        await answer(baku, requestId, "allow");
        await idle(baku);
        const [, , first, second, ...waits] = (await tools(baku)).map((t) => t.output);
        expect(first).toMatch(/^Not done yet/);
        expect(second).toMatch(/call keep_waiting first/);
        expect(waits.filter((output) => /Thank you/.test(output!))).toHaveLength(1);
        expect(waits.at(-1)).toBe("Nothing is waiting.");
      } finally {
        mock.toolSeconds = undefined;
      }
    });

    it("takes back the question of an agent that left before the answer", async () => {
      await send(baku, step("wait", { seconds: 30 }));
      const leave = new AbortController();
      const routine = { title: "Lanterns", prompt: "Look for lanterns", trigger: { kind: "every", minutes: 60 } };
      const headers = { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: baku.threadId, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "save_routine", arguments: routine } });
      const left = fetch(`http://127.0.0.1:${daemon.port}/mcp`, { method: "POST", headers, body, signal: leave.signal }).then((r) => r.text()).catch(() => "left");
      expect((await asked(baku)).title).toBe("Routine · Lanterns");
      leave.abort();
      expect(await left).toBe("left");
      await until("no question", () => !daemon.turns.listApprovals(baku.threadId).length);
      await client.call("threads.interrupt", { threadId: baku.threadId });
      await idle(baku);
      expect(await client.call("bakus.routines", { bakuId: baku.id })).toEqual([]);
    });

    it("asks about money every time, even when it is free to act", async () => {
      await client.call("bakus.update", { bakuId: baku.id, trust: "free" });
      const pay = [step("open", { url: url("/pay") }), step("type", { ref: "@Card number", text: "4242" }), step("click", { ref: "@Continue" })];
      for (let i = 0; i < 2; i++) {
        await send(baku, ...pay);
        const question = await asked(baku);
        expect(question.title).toBe("Buy · Continue");
        await answer(baku, question.requestId, "allow", true);
        await idle(baku);
      }
      const sent = await play(baku, step("open", { url: url("/form") }), step("type", { ref: "@Email", text: "a@b.c" }), step("click", { ref: "@Send" }));
      expect(sent.at(-1)!.output).toMatch(/Thank you/);
      await client.call("bakus.update", { bakuId: baku.id, trust: "careful" });
    });

    it("asks before Enter or Space presses a button that commits", async () => {
      set("/focus", `<button autofocus onclick="document.title='Bought'">Buy now</button>`);
      for (const keys of ["Enter", "Space"]) {
        await send(baku, step("open", { url: url("/focus") }), step("press", { keys }));
        const question = await asked(baku);
        expect(question.title).toBe("Buy · Buy now");
        await answer(baku, question.requestId, "deny");
        await idle(baku);
        expect(daemon.bakus.state(baku.id).tabs[0]!.title).toBe("Set");
      }
    });

    it("asks about the control that takes the click or the key, not the one that was named", async () => {
      const buy = `<button style="position:absolute;inset:40px 100px" onclick="document.title='Bought'">Buy now</button>`;
      set("/card", `<div style="cursor:pointer;position:relative;width:400px;height:120px">${"A lantern of washi paper. ".repeat(5)}${buy}</div>`);
      set("/focus-check", `<label><input type="checkbox"> Gift wrap</label><button autofocus onclick="document.title='Bought'">Buy now</button>`);
      await send(baku, step("open", { url: url("/card") }), step("click", { ref: "1" }));
      const question = await asked(baku);
      expect(question.title).toBe("Buy · Buy now");
      await answer(baku, question.requestId, "deny");
      await idle(baku);

      // Enter goes to the box, not to the button that had the focus.
      await play(baku, step("open", { url: url("/focus-check") }), step("type", { ref: "@Gift wrap", text: "on", enter: true }));
      expect((await tools(baku)).at(-1)!.status).toBe("done");
      expect(daemon.bakus.state(baku.id).tabs[0]!.title).toBe("Set");
    });

    it("asks before Enter in a box or a choice sends a payment", async () => {
      for (const type of ["checkbox", "radio"]) {
        set("/gift", `<form action="/sent" method="post"><input autocomplete="cc-number" aria-label="Card"><label><input type="${type}" name="gift"> Gift wrap</label><button>Pay now</button></form>`);
        await send(baku, step("open", { url: url("/gift") }), step("click", { ref: "@Gift wrap" }), step("press", { keys: "Enter" }));
        const question = await asked(baku);
        expect(question.title).toBe("Buy · Pay now");
        await answer(baku, question.requestId, "deny");
        await idle(baku);
      }
      const ticked = await play(baku, step("open", { url: url("/gift") }), step("press", { keys: "Tab" }), step("press", { keys: "Tab" }), step("press", { keys: "Space" }));
      expect(ticked.at(-1)!.status).toBe("done");
    });

    it("leaves passwords to the user and hands the browser over", async () => {
      set("/login", `<form><input type="password" aria-label="Password"></form>`);
      const typed = await play(baku, step("open", { url: url("/login") }), step("type", { ref: "@Password", text: "hunter2" }));
      expect(typed.at(-1)).toMatchObject({ status: "error", output: expect.stringMatching(/hand_over/) });

      await send(baku, step("hand_over", { reason: "Sign in" }), step("read"));
      const question = await asked(baku);
      expect(question.title).toBe("Your turn · Sign in");
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      await client.call("bakus.go", { bakuId: baku.id, to: { url: url("/long") } });
      expect(daemon.bakus.state(baku.id).holder).toBe("user");
      await answer(baku, question.requestId, "allow");
      await idle(baku);
      expect(daemon.bakus.state(baku.id).holder).toBe("baku");
      expect((await tools(baku)).find((t) => t.title.startsWith("Your turn"))!.output).toMatch(/The user is done\.\n\nLong/);
    });

    it("waits while the user has the mouse, and gets it back with a message", async () => {
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      await client.call("bakus.go", { bakuId: baku.id, to: { url: url("/") } });
      await play(baku, step("read"));
      expect(daemon.bakus.state(baku.id).holder).toBe("baku");

      await send(baku, step("wait", { seconds: 2 }), step("open", { url: url("/sent") }));
      await until("the wait", async () => true);
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      await expect(client.call("bakus.go", { bakuId: baku.id, to: "reload" })).resolves.toEqual({ ok: true });
      await new Promise((r) => setTimeout(r, 2800));
      expect(daemon.bakus.state(baku.id).tabs[0]!.url).toBe(url("/"));
      await client.call("bakus.hold", { bakuId: baku.id, holder: "baku" });
      await idle(baku);
      expect(daemon.bakus.state(baku.id).tabs[0]!.url).toBe(url("/sent"));
    });

    it("gets the mouse back with a message that waits its turn, not with a routine", async () => {
      await play(baku, step("open", { url: url("/") }));
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      daemon.turns.submit(baku.threadId, step("open", { url: url("/sent") }), [], "queue", { origin: { by: "routine", name: "Morning" } });
      await new Promise((r) => setTimeout(r, 600));
      expect(daemon.bakus.state(baku.id)).toMatchObject({ holder: "user", tabs: [{ url: url("/") }] });
      await client.call("threads.send", { threadId: baku.threadId, text: "say Hello", delivery: "queue" });
      expect(daemon.bakus.state(baku.id).holder).toBe("baku");
      await idle(baku);
      expect(daemon.bakus.state(baku.id).tabs[0]!.url).toBe(url("/sent"));
    });

    it("leaves out what waited its turn when it is stopped", async () => {
      await send(baku, step("wait", { seconds: 5 }));
      const { turnId } = daemon.turns.current(baku.threadId)!;
      const done: string[] = [];
      const first = daemon.bakus.act(baku.id, turnId, async () => {
        await new Promise((r) => setTimeout(r, 300));
        done.push("first");
      });
      const second = daemon.bakus.act(baku.id, turnId, async () => done.push("second"));
      await client.call("threads.interrupt", { threadId: baku.threadId });
      await expect(second).rejects.toThrow("Stopped");
      await first;
      expect(done).toEqual(["first"]);
    });

    it("never does in a new turn what the one before it asked for", async () => {
      await send(baku, step("wait", { seconds: 5 }));
      const { turnId } = daemon.turns.current(baku.threadId)!;
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      const late = daemon.bakus.act(baku.id, turnId, async () => "clicked");
      late.catch(() => {});
      await client.call("threads.send", { threadId: baku.threadId, text: step("wait", { seconds: 1 }), delivery: "steer" });
      await expect(late).rejects.toThrow("Stopped");
      await idle(baku);
    });

    it("is cleared even when a message comes in while it stops", async () => {
      daemon.turns.submit(baku.threadId, step("wait", { seconds: 5 }));
      daemon.turns.submit(baku.threadId, "say Steered", [], "steer");
      const cleared = daemon.bakus.clear(baku.id);
      daemon.turns.submit(baku.threadId, "say Queued", [], "queue");
      await cleared;
      expect(daemon.turns.isBusy(baku.threadId)).toBe(false);
      expect(await messages(baku)).toEqual([]);
    });

    it("refuses the user's clicks while it works, until they take control", async () => {
      await send(baku, step("wait", { seconds: 2 }));
      await until("running", () => daemon.turns.isRunning(baku.threadId));
      await expect(client.call("bakus.go", { bakuId: baku.id, to: "back" })).rejects.toThrow("Take control first");
      await idle(baku);
    });

    it("only gives files that are its own", async () => {
      writeFileSync(join(daemon.dir, "secret.txt"), "secret");
      writeFileSync(join(daemon.bakus.filesDir(baku.id), "cat.txt"), "cat");
      const upload = (file: string) => [step("open", { url: url("/form") }), step("upload", { ref: "@Photo", files: [file] })];
      expect((await play(baku, ...upload("../../../secret.txt"))).at(-1)).toMatchObject({ status: "error", output: expect.stringMatching(/outside your working folder/) });
      await send(baku, ...upload("cat.txt"));
      const question = await asked(baku);
      expect(question.title).toBe("Upload · cat.txt");
      await answer(baku, question.requestId, "allow");
      await idle(baku);
      expect((await tools(baku)).at(-1)!.output).toMatch(/cat\.txt/);
    });

    it("names the site of the frame that gets the file or the form", async () => {
      const other = url("/form").replace("127.0.0.1", "localhost");
      set("/around", `<iframe src="${other}" width="600" height="500"></iframe>`);
      writeFileSync(join(daemon.bakus.filesDir(baku.id), "cat.txt"), "a cat");
      const give = { files: ["cat.txt"] };
      for (const acts of [[step("upload", { ref: "@Photo", ...give })], [step("click", { ref: "@Photo" }), step("upload", give)], [step("click", { ref: "@Send" })]]) {
        await send(baku, step("open", { url: url("/around") }), ...acts);
        const question = await asked(baku);
        expect(question.input).toMatchObject({ site: new URL(other).host, page: url("/around") });
        await answer(baku, question.requestId, "deny");
        await idle(baku);
      }
    });

    it("streams its screen to those who watch, and only them", async () => {
      const other = await daemon.connect();
      await client.call("bakus.watch", { bakuId: baku.id, on: true });
      await play(baku, step("open", { url: url("/") }), step("click", { ref: "@Load more" }));
      await until("frames", () => eventsOf("baku.frame").length);
      expect(eventsOf("baku.pointer").some((e) => e.click && e.x > 0 && e.x < 1)).toBe(true);
      expect(other.events.some((e) => e.type === "baku.frame" || e.type === "baku.pointer")).toBe(false);
      await client.call("bakus.watch", { bakuId: baku.id, on: false });
      // A client that leaves without a word stops watching too.
      await other.call("bakus.watch", { bakuId: baku.id, on: true });
      other.ws.close();
      await new Promise((r) => setTimeout(r, 300));
      const before = client.events.length;
      await play(baku, step("open", { url: url("/form") }));
      expect(client.events.slice(before).some((e) => e.type === "baku.frame")).toBe(false);
    });

    it("gets back a mouse left behind, not one that somebody watches", async () => {
      const live = daemon.bakus["live"].get(baku.id)!;
      const later = () => {
        live.usedAt -= 10 * 60_000;
        return daemon.bakus["tick"]();
      };
      await play(baku, step("open", { url: url("/form") }));
      await client.call("bakus.watch", { bakuId: baku.id, on: true });
      await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
      await later();
      expect(daemon.bakus.state(baku.id).holder).toBe("user");
      await client.call("bakus.watch", { bakuId: baku.id, on: false });
      await later();
      expect(daemon.bakus.state(baku.id).holder).toBe("baku");
    });

    it("comes back to its page after its browser was closed from outside", async () => {
      await play(baku, step("open", { url: url("/form") }));
      const { chrome } = daemon.bakus["live"].get(baku.id)!.browser as unknown as { chrome: { child: ChildProcess } };
      chrome.child.kill();
      await until("closed", () => daemon.bakus.state(baku.id).browser === "off");
      expect((await play(baku, step("read"))).at(-1)!.output).toMatch(/^Contact/);
    });

    it("closes its browser while the disk is full, and opens it again", async () => {
      await play(baku, step("open", { url: url("/") }));
      daemon.sqlite.pragma("query_only = 1");
      await daemon.bakus.sleep(baku.id);
      daemon.sqlite.pragma("query_only = 0");
      expect(daemon.bakus.state(baku.id).browser).toBe("off");
      expect((await play(baku, step("open", { url: url("/") }))).at(-1)!.status).toBe("done");
    });

    it("comes back to its page after a rest", async () => {
      await play(baku, step("open", { url: url("/long") }));
      await client.call("bakus.sleep", { bakuId: baku.id });
      expect(daemon.bakus.state(baku.id).browser).toBe("off");
      const [read] = await play(baku, step("read"));
      expect(read!.output).toMatch(/^Long\n/);
    });
  });

  it("remembers, and tells its agent only when something changed", async () => {
    const baku = await newBaku("Yuki");
    const brief = (fresh = false) => {
      const { sessions } = daemon.store.getThread(baku.threadId)!;
      return fresh ? daemon.bakus.brief(daemon.store.getThread(baku.threadId)!) : sessions?.mock?.brief;
    };
    await play(baku, step("remember", { note: "Prefers red" }));
    const [note] = await client.call("bakus.notes", { bakuId: baku.id });
    expect(note).toMatchObject({ text: "Prefers red" });
    expect(brief(true)).toContain(`- [${note!.id}] Prefers red`);
    const first = brief();
    await play(baku, "say Hi");
    expect(brief()).not.toBe(first);
    const second = brief();
    await play(baku, "say Hi again");
    expect(brief()).toBe(second);
    await play(baku, step("remember", { note: "Prefers blue", replaces: note!.id }), step("forget", { id: note!.id }), step("forget", { id: "nope" }));
    expect(await client.call("bakus.notes", { bakuId: baku.id })).toEqual([]);
    expect((await tools(baku)).at(-1)).toMatchObject({ status: "error", output: "Note not found" });
  });

  it("runs its routines, and a watched page only wakes it when it changes", async () => {
    const baku = await newBaku("Hoshi");
    set("/price", "<p>Red lantern</p><p>12 €</p>");
    const save = (trigger: Parameters<typeof client.call<"bakus.saveRoutine">>[1]["trigger"], more = {}) =>
      client.call("bakus.saveRoutine", { bakuId: baku.id, title: "Price", prompt: "say Noted", trigger, enabled: true, ...more });
    const outcome = async (id: string) => (await client.call("bakus.routines", { bakuId: baku.id })).find((r) => r.id === id)?.lastOutcome;
    const watch = await save({ kind: "watch", url: url("/price"), minutes: 5 });
    await until("the first look", () => eventsOf("baku.routines").some((e) => e.bakuId === baku.id && e.routines[0]?.lastOutcome === "unchanged"));
    expect(await messages(baku)).toEqual([]);

    const due = () => {
      daemon.bakus["deps"].data.updateRoutine(watch.id, { nextAt: Date.now() - 1000 });
      return daemon.bakus["tick"]();
    };
    await due();
    expect(await outcome(watch.id)).toBe("unchanged");
    set("/price", "<p>Red lantern</p><p>9 €</p>");
    await due();
    await idle(baku);
    expect(await outcome(watch.id)).toBe("ran");
    const [message, reply] = await messages(baku);
    expect(message!.parts[0]).toEqual({ kind: "origin", by: "routine", name: "Price" });
    expect((message!.parts[1] as { text: string }).text).toContain("New on the page:\n> 9 €\nGone from the page:\n> 12 €");
    expect(reply!.parts).toMatchObject([{ kind: "text", text: "Noted" }]);
    expect(daemon.bakus.state(baku.id).said).toEqual({ text: "Noted", at: reply!.updatedAt });
    await play(baku, "say Nothing new.");
    expect(daemon.bakus.state(baku.id).said?.text).toBe("Noted");
    await client.call("bakus.clear", { bakuId: baku.id });
    expect(daemon.bakus.state(baku.id).said).toBeNull();
    // Its tabs are its own: the page was read on the side.
    expect(daemon.bakus.state(baku.id).tabs).toHaveLength(1);

    await expect(save({ kind: "once", at: Date.now() - 1000 })).rejects.toThrow("already past");
    await client.call("bakus.deleteRoutine", { bakuId: baku.id, routineId: watch.id });
    expect(daemon.bakus.state(baku.id).nextRunAt).toBeNull();
  });

  it("skips a routine missed for too long, and starts one that is due only once", async () => {
    const baku = await newBaku("Asa");
    const { data } = daemon.bakus["deps"];
    const routine = await client.call("bakus.saveRoutine", { bakuId: baku.id, title: "Morning", prompt: "say Good morning", trigger: { kind: "once", at: Date.now() + 60_000 }, enabled: true });
    const yesterday = Date.now() - 30 * 3_600_000;
    data.updateRoutine(routine.id, { nextAt: yesterday, trigger: { kind: "once", at: yesterday } });
    await daemon.bakus["tick"]();
    expect(data.routine(baku.id, routine.id)).toMatchObject({ lastOutcome: "missed", enabled: false, nextAt: null });
    expect(await messages(baku)).toEqual([]);
    data.updateRoutine(routine.id, { nextAt: Date.now() - 1000, enabled: true });
    await Promise.all([daemon.bakus["tick"](), daemon.bakus["tick"]()]);
    await idle(baku);
    expect((await messages(baku)).filter((m) => m.role === "user")).toHaveLength(1);
  });

  it("goes on with its routines when a turn that stopped left one waiting", async () => {
    const baku = await newBaku("Yoru");
    const { data } = daemon.bakus["deps"];
    const { id } = await client.call("bakus.saveRoutine", { bakuId: baku.id, title: "Morning", prompt: "say Good morning", trigger: { kind: "daily", time: "08:00", days: null }, enabled: true });
    const due = () => {
      data.updateRoutine(id, { nextAt: Date.now() - 1000 });
      return daemon.bakus["tick"]();
    };
    await send(baku, step("wait", { seconds: 5 }));
    await due();
    await client.call("threads.interrupt", { threadId: baku.threadId });
    await idle(baku);
    await due();
    await idle(baku);
    expect(data.routine(baku.id, id)?.lastOutcome).toBe("ran");
    expect(daemon.turns.queue(baku.threadId)).toEqual([]);
  });

  it("leaves the mouse to the user when a routine is due", async () => {
    const baku = await newBaku("Kumo");
    const routine = await client.call("bakus.saveRoutine", { bakuId: baku.id, title: "Morning", prompt: "say Good morning", trigger: { kind: "daily", time: "08:00", days: null }, enabled: true });
    await client.call("bakus.hold", { bakuId: baku.id, holder: "user" });
    daemon.bakus["deps"].data.updateRoutine(routine.id, { nextAt: Date.now() - 1000 });
    await daemon.bakus["tick"]();
    expect(daemon.bakus.state(baku.id).holder).toBe("user");
    expect(await messages(baku)).toEqual([]);
    await client.call("bakus.hold", { bakuId: baku.id, holder: "baku" });
    await daemon.bakus["tick"]();
    await idle(baku);
    expect(await messages(baku)).toHaveLength(2);
  });

  it("has the user confirm the routines it makes up", async () => {
    const baku = await newBaku("Kaze");
    const make = step("save_routine", { title: "News", prompt: "Read the news", trigger: { kind: "daily", time: "08:00", days: null } });
    await send(baku, make);
    const question = await asked(baku);
    expect(question).toMatchObject({ title: "Routine · News", input: { kind: "routine", prompt: "Read the news" } });
    await answer(baku, question.requestId, "deny");
    await idle(baku);
    expect(await client.call("bakus.routines", { bakuId: baku.id })).toEqual([]);
    await send(baku, make);
    await answer(baku, (await asked(baku)).requestId, "allow", true);
    await idle(baku);
    expect(await client.call("bakus.routines", { bakuId: baku.id })).toMatchObject([{ title: "News", enabled: true }]);
    // "Always" is not an answer to this one: the next is asked again.
    await send(baku, make);
    await answer(baku, (await asked(baku)).requestId, "deny");
    await idle(baku);
  });

  it("asks another Baku, never in a circle", async () => {
    const [umi, sora] = [await newBaku("Umi"), await newBaku("Sora", { job: "Knows the sky" })];
    const [list, reply] = await play(umi, step("ask_baku"), step("ask_baku", { name: "sora", message: "say Blue today" }));
    expect(list!.output).toContain("Sora: Knows the sky");
    expect(reply!.output).toBe("Blue today");
    expect((await messages(sora))[0]!.parts[0]).toEqual({ kind: "origin", by: "baku", name: "Umi" });
    await play(umi, step("ask_baku", { name: "Sora", message: step("ask_baku", { name: "Umi", message: "say hm" }) }));
    expect((await tools(sora)).at(-1)).toMatchObject({ status: "error", output: "Umi is already waiting for you: answer first." });
    expect((await play(umi, step("ask_baku", { name: "Nobody", message: "hi" }))).at(-1)!.output).toMatch(/No Baku named Nobody/);
  });

  it("gives another Baku the answer to its own question, whatever else is asked meanwhile", async () => {
    const [umi, sora] = [await newBaku("Nami"), await newBaku("Akari")];
    await send(sora, step("wait", { seconds: 1 }), "say Before");
    await send(umi, step("ask_baku", { name: "Akari", message: "say Mine" }));
    await until("the question", () => daemon.turns.queue(sora.threadId).length);
    await client.call("threads.send", { threadId: sora.threadId, text: `${step("wait", { seconds: 1 })}\nsay After`, delivery: "queue" });
    await idle(umi);
    expect((await tools(umi)).at(-1)!.output).toBe("Mine");
    await idle(sora);

    // Taken out of the queue: the answer to the same question, earlier, is not the answer to this one.
    await send(sora, step("wait", { seconds: 2 }));
    await send(umi, step("ask_baku", { name: "Akari", message: "say Mine" }));
    const queued = await until("the question", () => daemon.turns.queue(sora.threadId)[0]);
    await client.call("threads.dequeue", { threadId: sora.threadId, queueId: queued.id });
    await idle(umi);
    expect((await tools(umi)).at(-1)!.output).toBe("Akari did not answer.");
    await idle(sora);
  });

  it("asks first when another Baku wants something sent, even when it is free to act", async () => {
    const [umi, sora] = [await newBaku("Taki", { trust: "free" }), await newBaku("Mori", { trust: "free" })];
    daemon.turns.allowTool(sora.threadId, `baku:send@${new URL(url("/")).host}`);
    const order = [step("open", { url: url("/form") }), step("type", { ref: "@Email", text: "a@b.c" }), step("click", { ref: "@Send" })];
    await send(umi, step("ask_baku", { name: "Mori", message: order.join("\n") }));
    await answer(sora, (await asked(sora)).requestId, "deny");
    await idle(umi);
    expect((await tools(umi)).at(-1)!.output).toBe("Mori did not answer.");
    await play(sora, ...order);
    expect(daemon.bakus.state(sora.id).tabs[0]!.url).toBe(url("/sent"));
  });

  it("opens no sign-in window that was closed before it came", async () => {
    const baku = await newBaku("Hana");
    await play(baku, step("open", { url: url("/") }));
    const opening = client.call("bakus.signIn", { bakuId: baku.id, open: true });
    await client.call("bakus.signIn", { bakuId: baku.id, open: false });
    await opening;
    await until("closed", () => daemon.bakus.state(baku.id).browser === "off");
  });

  it("keeps to itself: not among the threads of other agents, not settled or deleted like one", async () => {
    const baku = await newBaku("Tsuki");
    const { threadId } = baku;
    const mcp = new Client({ name: "assistant", version: "1" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${"t".repeat(43)}` } } }));
    const ask = async (name: string, args: Record<string, unknown> = {}) => ((await mcp.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
    expect(await ask("list_threads")).not.toContain(threadId);
    for (const tool of ["get_thread", "read_thread", "interrupt_thread", "settle_thread"]) expect(await ask(tool, { threadId })).toMatch(/Thread not found/);
    expect(await ask("send_message", { threadId, text: "Buy it" })).toMatch(/Thread not found/);
    expect((await mcp.listTools()).tools.map((t) => t.name)).not.toContain("hand_over");
    await mcp.close();

    // Its agent cannot write the questions that let it act.
    const { threadId: own } = await newBaku("Hotaru", { providerId: "claude-code", model: "opus" });
    const agent = new Client({ name: "agent", version: "1" });
    await agent.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: own } } }));
    const forged = await agent.callTool({ name: "approval_prompt", arguments: { tool_name: "baku:send@example.com", input: { kind: "send", site: "example.com" } } });
    expect((forged.content as { text: string }[])[0]!.text).toMatch(/Not a tool of the agent/);
    await agent.close();

    await expect(client.call("threads.delete", { threadId })).rejects.toThrow(/conversation of a Baku/);
    await expect(client.call("threads.settle", { threadId, removeWorktree: false })).rejects.toThrow(/conversation of a Baku/);
    await expect(client.call("threads.agentNote", { threadId })).rejects.toThrow(/conversation of a Baku/);
    await expect(client.call("threads.update", { threadId, providerId: "cursor-nope" })).rejects.toThrow(/Unknown provider/);
  });

  it("leaves nothing behind", async () => {
    const baku = await newBaku("Ame");
    await play(baku, step("open", { url: url("/") }), step("remember", { note: "x" }));
    await client.call("bakus.delete", { bakuId: baku.id });
    expect(existsSync(join(daemon.dir, "bakus", baku.id))).toBe(false);
    expect(daemon.store.getThread(baku.threadId)).toBeUndefined();
    expect((await client.call("bakus.list", {})).bakus.some((b) => b.id === baku.id)).toBe(false);
    await expect(client.call("bakus.notes", { bakuId: baku.id })).rejects.toThrow("Baku not found");
  });

  it("does not outlive its deletion with a message that came in meanwhile", async () => {
    const { id, threadId } = await newBaku("Yuki");
    const close = daemon.bakus["closeEverything"].bind(daemon.bakus);
    vi.spyOn(daemon.bakus as unknown as { closeEverything: typeof close }, "closeEverything").mockImplementationOnce(async (bakuId) => {
      await close(bakuId);
      daemon.turns.submit(threadId, step("wait", { seconds: 5 }));
    });
    await client.call("bakus.delete", { bakuId: id });
    expect(daemon.turns.isRunning(threadId)).toBe(false);
    // Nor does its agent become an assistant that drives the user's threads.
    const late = await fetch(`http://127.0.0.1:${daemon.port}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: threadId } });
    expect(late.status).toBe(403);
  });

  it("forgets the sites it was signed in to", async () => {
    const baku = await newBaku("Kiri");
    await play(baku, step("open", { url: url("/") }));
    const home = join(daemon.dir, "bakus", baku.id);
    expect(readdirSync(home)).toContain("profile");
    daemon.turns.allowTool(baku.threadId, "baku:send@example.com");
    await client.call("bakus.forgetSites", { bakuId: baku.id });
    expect(readdirSync(home)).not.toContain("profile");
    expect(readdirSync(join(daemon.dir, "bakus", ".trash"))).toEqual([]);
    expect(await client.call("bakus.allowed", { bakuId: baku.id })).toEqual([]);
    expect(daemon.bakus.state(baku.id)).toMatchObject({ browser: "off", shotAt: null });
    expect((await client.call("bakus.shot", { bakuId: baku.id })).image).toBeNull();
  });

  describe("when something else takes the place of its files while the first ones are deleted", () => {
    const whileFirstMoves = (replace: () => void) =>
      vi.spyOn(Trash.prototype as unknown as { move(): void }, "move").mockImplementationOnce(() => {
        replace();
        throw new Error("EBUSY");
      });
    afterEach(() => vi.restoreAllMocks());

    it("leaves it in the place of its attachments", async () => {
      const baku = await newBaku("Sora");
      const note = { name: "note.txt", mime: "text/plain", dataBase64: Buffer.from("note").toString("base64") };
      await client.call("threads.send", { threadId: baku.threadId, text: "say Read.", attachments: [note] });
      await idle(baku);
      const attachments = join(daemon.dir, "attachments", baku.threadId);
      whileFirstMoves(() => {
        renameSync(attachments, join(daemon.dir, "gone"));
        mkdirSync(attachments);
        writeFileSync(join(attachments, "mine.txt"), "mine\n");
      });
      await client.call("bakus.delete", { bakuId: baku.id });
      expect(existsSync(join(daemon.dir, "bakus", baku.id))).toBe(false);
      expect(readdirSync(attachments)).toEqual(["mine.txt"]);
    });

    it("leaves it in the place of its picture", async () => {
      const baku = await newBaku("Hoshi");
      await play(baku, step("open", { url: url("/") }));
      await until("a picture", () => daemon.bakus.state(baku.id).shotAt);
      const home = join(daemon.dir, "bakus", baku.id);
      const picture = join(home, "screen.jpg");
      whileFirstMoves(() => {
        renameSync(picture, `${picture}.gone`);
        writeFileSync(picture, "mine\n");
      });
      await client.call("bakus.forgetSites", { bakuId: baku.id });
      expect(existsSync(join(home, "profile"))).toBe(false);
      expect(readFileSync(picture, "utf8")).toBe("mine\n");
    });
  });

  it("sleeps when the beta is turned off", async () => {
    const baku = await newBaku("Fuyu");
    await play(baku, step("open", { url: url("/") }));
    await client.call("settings.update", { bakus: false });
    await until("closed", () => daemon.bakus.state(baku.id).browser === "off");
    await expect(newBaku("Haru")).rejects.toThrow("Turn on Bakus");
    await client.call("settings.update", { bakus: true });
  });
});
