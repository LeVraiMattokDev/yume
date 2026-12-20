import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BOT_INSTRUCTIONS, BotService } from "../src/bots/bot.ts";
import { chunkText, markdownToHtml, type TgUpdate } from "../src/bots/telegram.ts";
import { openDb } from "../src/db/index.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import type { ProviderAdapter } from "../src/providers/types.ts";
import { SettingsService } from "../src/settings.ts";
import { Store } from "../src/store.ts";
import { TerminalManager } from "../src/terminal.ts";
import { ThreadService } from "../src/threads.ts";
import { EventBus, TurnRunner } from "../src/turns.ts";

const TOKEN = "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
const CHAT = 4242;

/** Telegram's Bot API as far as the bot uses it: updates are pushed by the test, calls are recorded. */
function fakeTelegram() {
  const updates: TgUpdate[] = [];
  const calls: { method: string; body: Record<string, any>; id?: number }[] = [];
  let wake: (() => void)[] = [];
  let nextUpdate = 1;
  let nextMessage = 100;
  const reply = (result: unknown, ok = true, code = 200) =>
    new Response(JSON.stringify(ok ? { ok, result } : { ok, error_code: code, description: String(result) }), { status: code });

  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = url.split("/").pop()!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (!url.includes(`/bot${TOKEN}/`)) return reply("Unauthorized", false, 401);
    if (method === "getUpdates") {
      const signal = init?.signal;
      while (!updates.some((u) => u.update_id >= body.offset)) {
        await new Promise<void>((resolve) => {
          wake.push(resolve);
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      }
      return reply(updates.filter((u) => u.update_id >= body.offset));
    }
    const call: (typeof calls)[number] = { method, body };
    calls.push(call);
    if (method === "getMe") return reply({ id: 1, is_bot: true, first_name: "Yume", username: "yume_test_bot" });
    if (method === "sendMessage") {
      call.id = ++nextMessage;
      return reply({ message_id: call.id, chat: { id: body.chat_id, type: "private" }, text: body.text });
    }
    return reply(true);
  }) as typeof fetch;

  const push = (u: Omit<TgUpdate, "update_id">) => {
    updates.push({ update_id: nextUpdate++, ...u });
    for (const w of wake.splice(0)) w();
  };
  const say = (text: string, extra: Record<string, unknown> = {}) =>
    push({ message: { message_id: nextMessage++, from: { id: CHAT, first_name: "Ada" }, chat: { id: CHAT, type: "private" }, text, ...extra } });
  const sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body);
  return { fetcher, push, say, calls, sent };
}

/** An agent that answers in Markdown and asks before running when told to. */
function agent() {
  const prompts: string[] = [];
  const adapter: ProviderAdapter = {
    descriptor: { id: "talk", label: "Talker", command: null, models: [], defaultModel: null, capabilities: { resume: true, mcp: false, interactiveApproval: true, images: true } },
    detect: async () => ({ state: "ready" }),
    async runTurn(ctx) {
      prompts.push(ctx.prompt);
      ctx.emit({ type: "session", sessionId: ctx.sessionId ?? `s-${ctx.turnId}` });
      if (ctx.prompt.includes("run ls")) {
        const decision = await ctx.requestApproval({ toolName: "Bash", title: "Run ls" });
        ctx.emit({ type: "text", text: decision === "allow" ? "Ran it." : "Skipped." });
        return;
      }
      ctx.emit({ type: "text", text: `**Sure**: ${ctx.prompt.split("\n\n").at(-1)}` });
    },
  };
  return { adapter, prompts };
}

const until = async (cond: () => unknown, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe("bot", () => {
  let dir: string;
  let store: Store;
  let turns: TurnRunner;
  let threads: ThreadService;
  let bot: BotService;
  let tg: ReturnType<typeof fakeTelegram>;
  let talk: ReturnType<typeof agent>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-bot-"));
    store = new Store(openDb(join(dir, "db.sqlite")).db);
    const registry = new ProviderRegistry();
    talk = agent();
    registry.register(talk.adapter);
    const bus = new EventBus();
    const settings = new SettingsService(store);
    settings.update({ scratchDir: dir, defaultMode: "approval-required" });
    turns = new TurnRunner(store, registry, bus, { dataDir: dir });
    threads = new ThreadService({ store, providers: registry, turns, terminals: new TerminalManager(bus), bus, settings, dataDir: dir });
    tg = fakeTelegram();
    bot = new BotService({ store, turns, threads, bus, providers: registry, fetch: tg.fetcher, apiBase: "http://tg", retryMs: 10 });
  });
  afterEach(() => {
    bot.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const pairChat = async () => {
    await bot.update({ token: TOKEN, providerId: "talk" });
    const { pairing } = bot.pair();
    tg.say(`/start ${pairing!.code}`);
    await until(() => bot.state().chats.length === 1);
  };

  it("refuses a token Telegram does not know", async () => {
    await expect(bot.update({ token: "999999:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef" })).rejects.toThrow("Telegram refused this token");
    expect(bot.state().configured).toBe(false);
  });

  it("pairs a chat with the code, and turns strangers away", async () => {
    await bot.update({ token: TOKEN, providerId: "talk" });
    expect(bot.state()).toMatchObject({ configured: true, username: "yume_test_bot" });
    const { pairing } = bot.pair();
    expect(pairing!.link).toBe(`https://t.me/yume_test_bot?start=${pairing!.code}`);

    tg.say("hello");
    await until(() => tg.sent().length === 1);
    expect(tg.sent()[0]!.text).toContain("This bot is private");
    expect(bot.state().chats).toEqual([]);

    tg.say(`/start ${pairing!.code}`);
    await until(() => bot.state().chats.length === 1);
    expect(bot.state()).toMatchObject({ status: "online", pairing: null, chats: [{ id: String(CHAT), name: "Ada", threadId: null }] });
    await until(() => tg.sent().some((m) => m.text.includes("Paired with Yume")));
    expect(tg.calls.some((c) => c.method === "setMyCommands")).toBe(true);
  });

  it("talks to the agent in a Yume thread and answers in Telegram HTML", async () => {
    await pairChat();
    tg.say("fix the build");
    await until(() => tg.sent().some((m) => m.text.includes("fix the build") && m.parse_mode === "HTML"));
    const answer = tg.sent().find((m) => m.parse_mode === "HTML")!;
    expect(answer.text).toBe("<b>Sure</b>: fix the build");
    expect(talk.prompts[0]).toBe(`${BOT_INSTRUCTIONS}\n\nfix the build`);
    expect(tg.calls.some((c) => c.method === "sendChatAction")).toBe(true);

    const threadId = bot.state().chats[0]!.threadId!;
    const thread = store.getThread(threadId)!;
    expect(thread.providerId).toBe("talk");
    // The thread shows what the user wrote, not the instructions.
    const user = store.listMessages(threadId).find((m) => m.role === "user")!;
    expect(user.parts).toEqual([{ kind: "text", text: "fix the build" }]);

    tg.say("/new");
    await until(() => bot.state().chats[0]!.threadId === null);
  });

  it("asks for approvals with buttons and answers them", async () => {
    await pairChat();
    tg.say("please run ls");
    await until(() => tg.sent().some((m) => m.reply_markup));
    const card = tg.sent().find((m) => m.reply_markup)!;
    expect(card.text).toContain("Allow Run ls?");
    const allow = card.reply_markup.inline_keyboard[0][0];
    expect(allow.text).toBe("Allow");

    tg.push({ callback_query: { id: "cb1", from: { id: CHAT, first_name: "Ada" }, message: { message_id: 1, chat: { id: CHAT, type: "private" } }, data: allow.callback_data } });
    await until(() => tg.sent().some((m) => m.text === "Ran it."));
    await until(() => tg.calls.some((c) => c.method === "editMessageText" && c.body.text.endsWith("Allowed")));
    expect(tg.calls.find((c) => c.method === "answerCallbackQuery")!.body.text).toBe("Allowed");
  });

  it("reports other threads, and a reply to the report goes to that thread", async () => {
    await pairChat();
    const other = await threads.create({ providerId: "talk", title: "Refactor" });
    turns.send(other.id, "rename things");
    await until(() => tg.sent().some((m) => m.text.startsWith("Done: Refactor")));
    const note = tg.calls.filter((c) => c.method === "sendMessage").find((c) => c.body.text.startsWith("Done: Refactor"))!;
    expect(note.body.text).toContain("Sure");

    tg.say("and the tests", { reply_to_message: { message_id: note.id } });
    await until(() => store.listMessages(other.id).filter((m) => m.role === "user").length === 2);
    // Not a thread of the bot: no instructions in front.
    expect(talk.prompts.at(-1)).toBe("and the tests");
    await until(() => tg.sent().some((m) => m.text.includes("and the tests") && m.parse_mode === "HTML"));

    await bot.update({ notify: false });
    turns.send(other.id, "once more");
    await turns.waitForIdle(other.id);
    await new Promise((r) => setTimeout(r, 50));
    expect(tg.sent().some((m) => m.text.includes("once more"))).toBe(false);
  });

  it("forgets the bot and its chats with the token", async () => {
    await pairChat();
    const state = await bot.update({ token: null });
    expect(state).toMatchObject({ configured: false, status: "off", chats: [], username: null });
  });
});

describe("telegram formatting", () => {
  it("turns the agents' Markdown into Telegram HTML", () => {
    expect(markdownToHtml("## Plan\n**bold** and *it* with `a<b>`\n[docs](https://x.dev/a)")).toBe(
      '<b>Plan</b>\n<b>bold</b> and <i>it</i> with <code>a&lt;b&gt;</code>\n<a href="https://x.dev/a">docs</a>',
    );
    expect(markdownToHtml("Run:\n```sh\nls <dir> && echo **x**\n```\ndone")).toBe("Run:\n<pre>ls &lt;dir&gt; &amp;&amp; echo **x**</pre>\ndone");
    expect(markdownToHtml("a * b * c and 2*3")).toBe("a * b * c and 2*3");
  });

  it("cuts long replies at paragraph boundaries", () => {
    const para = "word ".repeat(400).trim();
    const chunks = chunkText(`${para}\n\n${para}\n\n${para}`, 3500);
    expect(chunks.length).toBe(3);
    expect(chunks.every((c) => c.length <= 3500)).toBe(true);
    expect(chunkText("x".repeat(9000), 4000).map((c) => c.length)).toEqual([4000, 4000, 1000]);
  });
});
