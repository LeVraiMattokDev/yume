import type { MessagePart } from "@yume/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.ts";
import { searchMessages } from "../src/search.ts";
import { Store } from "../src/store.ts";

describe("search in messages", () => {
  let store: Store;
  let projectId: string;
  beforeEach(() => {
    store = new Store(openDb(":memory:").db);
    projectId = store.createProject({ name: "demo", path: "/tmp/demo" }).id;
  });

  const thread = (title: string) =>
    store.createThread({ projectId, providerId: "mock", model: null, title, mode: "full-access", effort: null, cwd: "/tmp/demo", worktree: null, parentThreadId: null }).id;
  const say = (threadId: string, parts: MessagePart[] | string, role: "user" | "assistant" | "system" = "assistant") =>
    store.insertMessage({ threadId, turnId: null, role, parts: typeof parts === "string" ? [{ kind: "text", text: parts }] : parts, state: "complete" }).id;
  const search = (query: string, limit = 20) => searchMessages(store, query, limit, () => false);

  it("ignores case and accents, and gives the match as it was written", async () => {
    const id = say(thread("A"), "Le Café\nDéjà ouvert");
    say(thread("B"), "nothing here");
    expect(await search("cafe deja")).toEqual([{ threadId: expect.any(String), messageId: id, before: "Le ", match: "Café\nDéjà", after: " ouvert" }]);
    expect(await search("CAFÉ")).toHaveLength(1);
  });

  it("keeps the match in place when folding changes the length of the text", async () => {
    say(thread("A"), "İİ cafe\u0301! 각 l’agent");
    expect((await search("café"))[0]).toMatchObject({ before: "İİ ", match: "cafe\u0301", after: "! 각 l’agent" });
    expect((await search("l'agent"))[0]).toMatchObject({ before: "İİ cafe\u0301! 각 ", match: "l’agent" });
  });

  it("includes the whole original character when matching part of its decomposition", async () => {
    say(thread("A"), "text 각 end");
    expect((await search("ᅡᆨ"))[0]).toMatchObject({ before: "text ", match: "각", after: " end" });
  });

  it("does not return every message when the entire query folds away", async () => {
    say(thread("A"), "written without an accent");
    expect(await search("\u0301\u0300")).toEqual([]);
    expect((await search("\u0301   written"))[0]?.match).toBe("written");
  });

  it("keeps accents and emoji around matches in a long reply", async () => {
    say(thread("A"), "b".repeat(1023) + "🌕" + "각".repeat(1800) + " TEST cafe\u0301! right");
    expect((await search("cafe"))[0]).toMatchObject({ before: "…TEST ", match: "cafe\u0301", after: "! right" });
  });

  it("preserves private-use glyphs in the source instead of splitting the excerpt at them", async () => {
    const text = "a\uE000b needle c\uE000d";
    say(thread("A"), text);
    expect((await search("needle"))[0]).toMatchObject({ before: "a\uE000b ", match: "needle", after: " c\uE000d" });
  });

  it("does not cut a surrogate pair at either edge of a snippet", async () => {
    say(thread("A"), "a🌕" + "b".repeat(39) + "needle" + "c".repeat(159) + "🐈d");
    const [hit] = await search("needle");
    expect(hit!.before).toEqual("…" + "b".repeat(39));
    expect(hit!.after).toEqual("c".repeat(159) + "…");
  });

  it("takes the query literally", async () => {
    const a = thread("A");
    say(a, "100% of node_modules (all)");
    say(a, "1000 of nodeXmodules");
    for (const query of ["100% of", "node_modules", "(all)"]) expect(await search(query)).toHaveLength(1);
    expect(await search(".*")).toEqual([]);
  });

  it("reads what the user sees: no tool payload, no thinking, no notice", async () => {
    const a = thread("A");
    say(a, [
      { kind: "reasoning", text: "needle" },
      { kind: "tool", toolId: "1", name: "Bash", title: "Run · needle", input: { command: "needle" }, output: "needle", status: "done" },
      { kind: "text", text: "Done." },
    ]);
    say(a, "needle", "system");
    expect(await search("needle")).toEqual([]);
    say(a, "a needle", "user");
    expect(await search("needle")).toHaveLength(1);
  });

  it("gives the latest first, a few per thread, settled threads included", async () => {
    const [old, chatty] = [thread("old"), thread("chatty")];
    const first = say(old, "needle");
    store.updateThread(old, { archivedAt: Date.now() });
    // More than a page of messages between the two.
    const ids = Array.from({ length: 250 }, (_, i) => say(chatty, `needle ${i}`));
    expect((await search("needle")).map((h) => h.messageId)).toEqual([ids[249], ids[248], ids[247], first]);
    expect(await search("needle", 2)).toHaveLength(2);
  });

  it("cuts a long text around the match, between two words", async () => {
    say(thread("A"), `${"before ".repeat(30)}needle${" after".repeat(60)}`);
    const [hit] = await search("needle");
    expect(hit!.before).toMatch(/^…(before )+$/);
    expect(hit!.after).toMatch(/^( after)+…$/);
    expect(hit!.before.length + hit!.after.length).toBeLessThan(210);
  });

  it("leaves the Markdown signs out of the excerpt", async () => {
    say(thread("A"), "## Fix\n\n- The **needle** is back in `finally`: 2 * 3.\n\n```ts\nrun();\n```");
    say(thread("B"), "- pin - box");
    expect((await search("needle"))[0]).toMatchObject({ before: "Fix The ", match: "needle", after: " is back in finally: 2 * 3. run(); " });
    expect((await search("pin"))[0]).toMatchObject({ before: "", match: "pin", after: " - box" });
  });

  it("shows the words of a link, not where it leads", async () => {
    say(thread("A"), "See [the docs](https://example.com/a) and ![a picture](<out/a b.png>): the draft of handlers[name](event).");
    expect((await search("draft"))[0]).toMatchObject({ before: "…and a picture: the ", after: " of handlers[name](event)." });
    expect((await search("the docs"))[0]).toMatchObject({ before: "See ", match: "the docs", after: " and a picture: the draft of handlers[name](event)." });
    expect((await search("example"))[0]).toMatchObject({ before: "See [the docs](https://", match: "example" });
  });

  it("stops once cancelled", async () => {
    const a = thread("A");
    for (let i = 0; i < 250; i++) say(a, "hay");
    let pages = 0;
    const read = store.messageTexts.bind(store);
    store.messageTexts = (...args) => (pages++, read(...args));
    await searchMessages(store, "needle", 20, () => pages === 1);
    expect(pages).toBe(1);
  });
});
