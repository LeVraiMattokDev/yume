import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DaemonEvent, MessagePart } from "@yume/protocol";
import { ArtifactService } from "../src/artifacts.ts";
import { openDb } from "../src/db/index.ts";
import { serveFrame } from "../src/frame.ts";
import { Store } from "../src/store.ts";
import { EventBus, MessageAssembler, type TurnRunner } from "../src/turns.ts";

describe("artifacts", () => {
  let dir: string;
  let opened: ReturnType<typeof openDb>;
  let artifacts: ArtifactService;
  let threadId: string;
  let events: DaemonEvent[];
  let cards: MessagePart[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "yume-artifacts-"));
    opened = openDb(join(dir, "yume.db"));
    const store = new Store(opened.db);
    const project = store.createProject({ name: "shop", path: dir });
    const thread = store.createThread({ projectId: project.id, providerId: "mock", model: null, mode: "auto-accept-edits", effort: null, cwd: dir, worktree: null, parentThreadId: null });
    threadId = thread.id;
    const bus = new EventBus();
    events = [];
    cards = [];
    bus.on("event", (e) => events.push(e));
    const turns = { showArtifact: (_threadId: string, part: MessagePart) => cards.push(part) } as unknown as TurnRunner;
    artifacts = new ArtifactService({ db: opened.db, turns, bus });
  });

  afterEach(() => {
    opened.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps every version, and shows each one in the reply", () => {
    const { id } = artifacts.create(threadId, { title: "Menu", kind: "html", content: "<h1>Menu</h1>" });
    artifacts.update(id, { content: "<h1>Winter menu</h1>", title: "Winter menu", note: "Dishes of the season" });

    expect(artifacts.get(id)).toMatchObject({ title: "Winter menu", version: 2, template: null });
    expect(artifacts.read(id).content).toBe("<h1>Winter menu</h1>");
    expect(artifacts.read(id, 1).content).toBe("<h1>Menu</h1>");
    expect(artifacts.versions(id).map((v) => v.note)).toEqual([null, "Dishes of the season"]);
    expect(cards).toEqual([
      { kind: "artifact", artifactId: id, version: 1, title: "Menu", artifactKind: "html" },
      { kind: "artifact", artifactId: id, version: 2, title: "Winter menu", artifactKind: "html" },
    ]);
  });

  it("brings an older version back as a new one, without a card", () => {
    const { id } = artifacts.create(threadId, { title: "Logo", kind: "svg", content: "<svg/>" });
    artifacts.update(id, { content: "<svg><circle/></svg>" });
    expect(artifacts.restore(id, 1).version).toBe(3);
    expect(artifacts.read(id).content).toBe("<svg/>");
    expect(cards).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "artifact.updated", artifact: { version: 3 } });
  });

  it("refuses an empty content and an unknown artifact", () => {
    expect(() => artifacts.create(threadId, { title: "Nothing", kind: "html", content: " \n" })).toThrow("Empty artifact");
    expect(() => artifacts.get("art_none")).toThrow("Artifact not found");
  });

  it("goes with its thread", () => {
    const { id } = artifacts.create(threadId, { title: "Menu", kind: "html", content: "<h1>Menu</h1>" });
    new Store(opened.db).deleteThread(threadId);
    expect(artifacts.list()).toEqual([]);
    expect(() => artifacts.read(id, 1)).toThrow("Version not found");
  });

  it("has one card per artifact in a reply, at its last version", () => {
    const published: DaemonEvent[] = [];
    const message = { id: "msg", threadId, turnId: "turn", role: "assistant" as const, parts: [], state: "streaming" as const, createdAt: 0, updatedAt: 0 };
    const assembler = new MessageAssembler(message, (e) => published.push(e));
    const put = (version: number) =>
      assembler.put({ kind: "artifact", artifactId: "art_1", version, title: "Menu", artifactKind: "html" }, (p) => p.kind === "artifact" && p.artifactId === "art_1");
    put(1);
    assembler.apply({ type: "text.delta", text: "And now in green." });
    put(2);
    expect(assembler.message.parts.map((p) => p.kind)).toEqual(["artifact", "text"]);
    expect(published.at(-1)).toMatchObject({ type: "message.part", partIndex: 0, part: { version: 2 } });
  });
});

describe("frame", () => {
  let server: Server;
  let base: string;

  beforeEach(async () => {
    server = createServer((req, res) => {
      if (!serveFrame(req.url ?? "/", res)) res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(() => server.close());

  const policyOf = async (path: string) => (await fetch(base + path)).headers.get("content-security-policy") ?? "";

  it("keeps a page from sending requests, and from leaving for another site", async () => {
    for (const kind of ["ui", "artifact"]) {
      expect(await policyOf(`/frame/${kind}`)).toContain("frame-src 'self'");
      const page = await policyOf(`/frame/${kind}/page`);
      expect(page).toContain("default-src 'none'");
      expect(page).toContain("form-action 'none'");
      expect(page).not.toContain("connect-src");
    }
  });

  it("only lets artifacts load libraries", async () => {
    expect(await policyOf("/frame/ui/page")).not.toContain("https:");
    expect(await policyOf("/frame/artifact/page")).toContain("https://cdnjs.cloudflare.com");
  });

  it("serves nothing else", async () => {
    for (const path of ["/frame", "/frame/other", "/frame/ui/page/more", "/frame/toString"]) expect((await fetch(base + path)).status).toBe(404);
  });
});
