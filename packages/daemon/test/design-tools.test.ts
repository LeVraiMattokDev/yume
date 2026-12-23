import { createSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { Message } from "@yume/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBrowser } from "../src/baku/chrome.ts";
import { EXAMPLE_NAMES, SKILL_NAMES } from "../src/design/library.ts";
import { describeReading } from "../src/mcp/describe.ts";
import { DESIGN_INSTRUCTIONS } from "../src/mcp/design-tools.ts";
import { THREAD_HEADER } from "../src/mcp/yume-server.ts";
import { startDaemon, until, type TestDaemon } from "./fixtures/daemon.ts";

type Content = { type: string; text?: string; mimeType?: string; data?: string }[];

describe("design tools", { timeout: 60_000 }, () => {
  let daemon: TestDaemon;
  let ui: Awaited<ReturnType<TestDaemon["connect"]>>;
  let threadId: string;
  let agent: Client;

  beforeAll(async () => {
    daemon = await startDaemon();
    ui = await daemon.connect();
    const projectId = (await ui.call("projects.create", { name: "shop", path: daemon.dir })).id;
    threadId = (await ui.call("threads.create", { projectId, providerId: "mock", mode: "approval-required" })).id;
    agent = new Client({ name: "test", version: "1" });
    const headers = { Authorization: `Bearer ${"t".repeat(43)}`, [THREAD_HEADER]: threadId };
    await agent.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), { requestInit: { headers } }));
  });
  afterAll(() => daemon.stop());

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await agent.callTool({ name, arguments: args }, { timeout: 60_000 });
    const content = result.content as Content;
    return { content, text: content.map((c) => c.text ?? "").join("\n"), isError: Boolean(result.isError) };
  };
  const make = async (content: string, more: Record<string, unknown> = {}) => {
    const { text } = await call("create_artifact", { title: "Menu", kind: "html", template: "design", content, ...more });
    return { text, id: /art_[\w-]+/.exec(text)![0] };
  };
  const messages = () => daemon.store.listMessages(threadId);
  const idle = () => until("the end of the turns", () => !daemon.turns.isBusy(threadId), 50_000);

  it("gives the guide and the examples, first as lists", async () => {
    const guide = (await call("design_skill")).text;
    for (const name of SKILL_NAMES) expect(guide).toContain(`- ${name}: `);
    expect((await call("design_skill", { name: "color" })).text).toMatch(/^# Color/);
    const examples = (await call("design_example")).text;
    for (const name of EXAMPLE_NAMES) expect(examples).toContain(`- ${name}: `);
    const { content } = await call("design_example", { name: "tide" });
    expect(content[0]!.text).toContain("Why it works");
    expect(content[1]!.text).toMatch(/^<!doctype html>/);
  });

  it("is announced to the agent of a thread in a few words", () => {
    expect(agent.getInstructions()).toContain(DESIGN_INSTRUCTIONS);
    expect(DESIGN_INSTRUCTIONS.length).toBeLessThanOrEqual(400);
  });

  it("says what the source shows, for a design only", async () => {
    const slop = readFileSync(new URL("./fixtures/slop.html", import.meta.url), "utf8");
    const made = await make(slop);
    expect(made.text).toContain("- Blocked by the frame: cdn.jsdelivr.net");
    expect(made.text).toContain("look_at_artifact");
    const updated = await call("update_artifact", { id: made.id, edits: [{ old: "Lorem ipsum dolor sit amet.", new: "Three rooms." }] });
    expect(updated.text).not.toContain("Lorem ipsum");
    expect(updated.text).toContain("- No viewport");
    expect((await make(slop, { template: undefined })).text).not.toContain("Seen in the source");
  });

  it("has nothing to show of a text", async () => {
    const { id } = await make("# Menu", { kind: "markdown" });
    expect(await call("look_at_artifact", { id })).toMatchObject({ isError: true, text: '"Menu" is text (markdown): there is nothing to look at.' });
  });

  it("reads well in the thread, whatever the agent calls its tools", () => {
    const title = (name: string, input: unknown) => describeReading({ toolId: "1", name, title: name, input })?.title;
    expect(title("mcp__yume__design_skill", {})).toBe("Design guide");
    expect(title("MCP · yume · design_skill", { name: "color" })).toBe("Design guide · color");
    expect(title("yume design_example", { name: "tide" })).toBe("Example · tide");
    expect(title("mcp_yume_look_at_artifact-3", { id: "art_1", width: "phone" })).toBe("Look on a phone");
    expect(title("mcp__yume__chat_ui_guide", {})).toBe("Interface guide");
    expect(title("MCP · yume · read_artifact", { id: "art_1" })).toBe("Artifact source");
    expect(title("MCP · notes · design_skill", {})).toBeUndefined();
  });

  it("keeps what the user asked for with the message, in the queue and after a rewind", async () => {
    await ui.call("threads.send", { threadId, text: "Hello" });
    await ui.call("threads.send", { threadId, text: "say Later", design: "poster", delivery: "queue" });
    expect(daemon.turns.queue(threadId)).toMatchObject([{ text: "say Later", design: "poster" }]);
    await ui.call("threads.interrupt", { threadId });
    const queueId = daemon.turns.queue(threadId)[0]!.id;
    await daemon.turns.waitForIdle(threadId);
    await ui.call("threads.promote", { threadId, queueId });
    const sent = await until<Message>("the message", () => messages().find((m) => m.role === "user" && m.parts.some((p) => p.kind === "design")));
    expect(sent.parts).toEqual([{ kind: "design", of: "poster" }, { kind: "text", text: "say Later" }]);
    await ui.call("threads.interrupt", { threadId });
    await idle();
    expect(await ui.call("threads.rewind", { threadId, messageId: sent.id, restoreFiles: false })).toMatchObject({ text: "say Later", design: "poster" });
  });

  describe.skipIf(!findBrowser())("with a browser", () => {
    it("shows both widths, what the frame refused and what went wrong", async () => {
      const { id } = await make(
        '<!doctype html><title>x</title><body style="margin:0"><div style="width:900px;height:1700px;background:#175">Menu</div><img src="https://example.com/a.png"><script>nowhere()</script>',
      );
      const { content, text } = await call("look_at_artifact", { id });
      expect(content.map((c) => c.type)).toEqual(["text", "image", "image", "image", "text", "image", "image", "image", "text"]);
      expect(content[1]).toMatchObject({ mimeType: "image/jpeg" });
      expect(Buffer.from(content[1]!.data!, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
      expect(text).toContain("Desktop, 1280 by 800");
      expect(text).toContain("Script error: Uncaught ReferenceError: nowhere is not defined");
      expect(text).toContain("Blocked by the frame: https://example.com/a.png");
      expect(text.split("Phone, 390 by 844")[1]).toContain("Wider than the screen: 900 px on 390");
      expect(text.split("Phone, 390 by 844")[0]).not.toContain("Wider than the screen");
    });

    it("lets the page reach no address of its choice", async () => {
      let reached = 0;
      const tcp = createServer((socket) => void (reached++, socket.destroy()));
      const udp = createSocket("udp4").on("message", () => reached++);
      await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
      await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
      const stun = `new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udp.address().port}" }] })`;
      const { id } = await make(
        `<!doctype html><link rel="preconnect" href="http://127.0.0.1:${(tcp.address() as AddressInfo).port}"><p>Menu</p>
         <iframe srcdoc='<script>const c = ${stun}; c.createDataChannel("x"); c.createOffer().then((o) => c.setLocalDescription(o))</script>'></iframe>`,
      );
      expect((await call("look_at_artifact", { id, width: "phone" })).isError).toBe(false);
      tcp.close();
      udp.close();
      expect(reached).toBe(0);
    });

    it("goes on after a page that never ends", async () => {
      const stuck = await make("<p>Menu</p><script>while (true);</script>");
      expect(await call("look_at_artifact", { id: stuck.id, width: "phone" })).toMatchObject({ isError: true, text: "The page does not answer: a script may never end." });
      const { id } = await make('<svg viewBox="0 0 9 9"><circle r="4" cx="4.5" cy="4.5"/></svg>', { kind: "svg" });
      expect((await call("look_at_artifact", { id, width: "phone" })).content.map((c) => c.type)).toEqual(["text", "image", "text"]);
    });

    it("takes the demo agent through the whole path", async () => {
      await ui.call("threads.send", { threadId, text: "Lanterns on the river, for the shop window", design: "poster" });
      await idle();
      const reply = messages().at(-1)!;
      const tools = reply.parts.flatMap((p) => (p.kind === "tool" ? [`${p.title}: ${p.status}`] : []));
      expect(tools).toEqual([
        "Design guide · start: done",
        "Design guide · color: done",
        "Example · oompah: done",
        "Artifact · Lanterns on the river: done",
        "Look at the design: done",
        "Artifact: done",
        "Look on a phone: done",
      ]);
      const [artifact] = await ui.call("artifacts.list", { threadId });
      expect(artifact).toMatchObject({ template: "design", version: 2 });
      const looks = reply.parts.flatMap((p) => (p.kind === "tool" && p.title.startsWith("Look") ? [p.output] : []));
      expect(looks.join()).not.toMatch(/Script error|Blocked|Wider/);
    });
  });
});
