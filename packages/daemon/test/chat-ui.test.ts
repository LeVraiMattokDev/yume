import { Script } from "node:vm";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Message } from "@yume/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listOf, niceTicks } from "../src/chat-ui/chart.ts";
import { CHAT_UI_GUIDE, CHAT_UI_HINT } from "../src/chat-ui/guide.ts";
import { cellNumber, drawable, fillTemplate, readTemplate, UI_PAGE } from "../src/chat-ui/page.ts";
import { FREE_TOOLS } from "../src/mcp/free-tools.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon, type TestDaemon } from "./fixtures/daemon.ts";

describe("drawable", () => {
  it("leaves out what is only half written", () => {
    expect(drawable("<p>Hello</")).toBe("<p>Hello");
    expect(drawable("<p>Fish &am")).toBe("<p>Fish ");
    expect(drawable("<p>One</p><style>p { color: r")).toBe("<p>One</p>");
    expect(drawable("<p>One</p><script>const a = 1 <")).toBe("<p>One</p>");
  });

  it("keeps the styles and scripts that are whole", () => {
    const whole = "<style>p { color: red }</style><p>One</p><script>go()</script>";
    expect(drawable(whole)).toBe(whole);
    expect(drawable(`${whole}<script>later(`)).toBe(whole);
  });
});

describe("templates", () => {
  const values: Record<string, string> = { train: "the 07:42", people: "2" };

  it("fills the text to send", () => {
    expect(fillTemplate("Book {train} for {people}.", (name) => values[name] ?? "")).toBe("Book the 07:42 for 2.");
    expect(fillTemplate("  Go with { train }\n please", (name) => values[name] ?? "")).toBe("Go with the 07:42 please");
  });

  it("recognizes a text that was sent, and reads its values back", () => {
    expect(readTemplate("Book {train} for {people}.", ["Hello", "Book the 07:42 for 2."])).toEqual(values);
    expect(readTemplate("Is it 5 (or 6)?", ["Is it 5 (or 6)?"])).toEqual({});
    expect(readTemplate("Yes", ["Yes, but not now"])).toBeNull();
  });
});

describe("tables", () => {
  it("reads the number of a cell", () => {
    const cells = { "1 245,50 €": 1245.5, "$1,245.50": 1245.5, "12,345": 12345, "3.4%": 3.4, "\u22125 km": -5, "1 h 58": 1 };
    for (const [text, number] of Object.entries(cells)) expect(cellNumber(text), text).toBe(number);
  });

  it("does not take a text, a date or an hour for a number", () => {
    for (const text of ["Kyoto", "2026-01-02", "07:42", "v2", ""]) expect(cellNumber(text), text).toBeNaN();
  });
});

describe("charts", () => {
  it("reads a list, written either way", () => {
    expect(listOf("Jan, Feb,Mar ")).toEqual(["Jan", "Feb", "Mar"]);
    expect(listOf('["Paris, France", 3]')).toEqual(["Paris, France", "3"]);
    expect(listOf(" ")).toEqual([]);
  });

  it("graduates an axis with a few round values", () => {
    expect(niceTicks(0, 47)).toEqual([0, 20, 40, 60]);
    expect(niceTicks(0, 1)).toEqual([0, 0.5, 1]);
    expect(niceTicks(-12, 30)).toEqual([-20, 0, 20, 40]);
    expect(niceTicks(5, 5).length).toBeGreaterThan(1);
  });
});

it("serves a page whose script stands alone", () => {
  const [, script] = /<script>([\s\S]*)<\/script>/.exec(UI_PAGE)!;
  expect(() => new Script(script!)).not.toThrow();
});

describe("what agents are told", () => {
  let daemon: TestDaemon;
  beforeAll(async () => {
    daemon = await startDaemon();
  });
  afterAll(() => daemon.stop());

  const connect = async (threadId?: string) => {
    const client = new Client({ name: "test", version: "1" });
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, ...(threadId ? { [THREAD_HEADER]: threadId } : {}) };
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
    return client;
  };

  it("goes to the agent of a thread, not to an assistant outside Yume", async () => {
    const app = await daemon.connect();
    const thread = await app.call("threads.create", { providerId: "mock" });
    const inside = await connect(thread.id);
    expect(inside.getInstructions()).toContain(CHAT_UI_HINT);
    expect(CHAT_UI_HINT.length).toBeLessThanOrEqual(400);
    const answer = await inside.callTool({ name: "chat_ui_guide", arguments: {} });
    expect(answer.content).toEqual([{ type: "text", text: CHAT_UI_GUIDE }]);
    expect(FREE_TOOLS).toContain("chat_ui_guide");

    const outside = await connect();
    expect(outside.getInstructions()).not.toContain(CHAT_UI_HINT);
    expect((await outside.listTools()).tools.map((t) => t.name)).not.toContain("chat_ui_guide");
    await inside.close();
    await outside.close();
  });

  it("comes with a message sent from an interface, which keeps the name of that interface", async () => {
    const app = await daemon.connect();
    const { id: threadId } = await app.call("threads.create", { providerId: "mock" });
    const runTurn = vi.spyOn(daemon.providers.get("mock")!, "runTurn").mockResolvedValue(undefined);
    const messages = () => app.call("threads.messages", { threadId }) as Promise<Message[]>;
    await app.call("threads.send", { threadId, text: "Which train?" });
    await daemon.turns.waitForIdle(threadId);
    const answerTo = `${(await messages()).at(-1)!.id}:0:0`;
    await app.call("threads.send", { threadId, text: "The 07:42", answerTo });
    await daemon.turns.waitForIdle(threadId);
    // Background writing runs in its own session. Only these prompts belong to the conversation.
    const conversation = runTurn.mock.calls.filter(([turn]) => turn.threadId === threadId);
    expect(conversation.map(([turn]) => turn.prompt)).toEqual(["Which train?", "The 07:42\n\n(Sent with the interface you drew.)"]);
    expect((await messages()).at(-2)!.parts).toEqual([{ kind: "answer", to: answerTo }, { kind: "text", text: "The 07:42" }]);
    runTurn.mockRestore();
  });
});
