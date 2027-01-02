import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, it } from "vitest";
import { openDb } from "../src/db/index.ts";
import { FileStreams } from "../src/file-stream.ts";
import { MAX_IMAGE_BYTES } from "../src/files.ts";
import { CursorStreamParser } from "../src/providers/cursor.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { fileHandlers } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { storeToolImages } from "../src/tool-images.ts";
import { EventBus, MessageAssembler, TurnRunner } from "../src/turns.ts";
import { canLinkFiles } from "./fixtures/links.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "external-images-")));
const cwd = join(dir, "project");
mkdirSync(cwd);
const { db, sqlite } = openDb(join(dir, "db.sqlite"));
const store = new Store(db);
const project = store.createProject({ name: "Project", path: cwd });
const thread = () => store.createThread({ projectId: project.id, providerId: "cursor", model: null, mode: "approval-required", effort: null, cwd, worktree: null, parentThreadId: null }).id;
const threadId = thread();
const other = thread();
const turns = new TurnRunner(store, new ProviderRegistry(), new EventBus(), { dataDir: dir });
const roots = (id: string) => ({ cwd, attachments: join(dir, "attachments", id) });
const handlers = fileHandlers(roots, new FileStreams(roots, { allowedOrigins: [], publicUrl: null }), "local", (id, path) => turns.hasExternalImage(id, path));
const owner = { device: null };
const png = Buffer.from("iVBORw0KGgo=", "base64");

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function record(path: string) {
  const message = store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [] });
  const assembler = new MessageAssembler(message, () => {}, (sources) => storeToolImages(sources, cwd, dir, threadId));
  const parser = new CursorStreamParser();
  for (const subtype of ["started", "completed"]) {
    const tool_call = { readToolCall: { args: { path }, result: { success: {} } } };
    for (const event of parser.push(JSON.stringify({ type: "tool_call", subtype, call_id: "read", tool_call }))) assembler.apply(event);
  }
  store.saveMessage(assembler.message);
  return message.id;
}

it("authorizes the demo WebP when the live tool part is published, before SQLite catches up", async () => {
  const path = join(mkdtempSync(join(dir, "yume-review-crops-")), "home.webp");
  copyFileSync(join(import.meta.dirname, "../../../docs/screenshots/01-home.webp"), path);
  const registry = new ProviderRegistry();
  registry.register(new MockProvider());
  const bus = new EventBus();
  const runner = new TurnRunner(store, registry, bus, { dataDir: dir });
  const id = store.createThread({ projectId: project.id, providerId: "mock", model: "cloud", mode: "full-access", effort: null, cwd, worktree: null, parentThreadId: null }).id;
  let live = false;
  bus.on("event", (event) => {
    if (event.type === "message.part" && event.part.kind === "tool" && event.part.status === "done") {
      live = runner.hasExternalImage(id, path) && !turns.hasExternalImage(id, path);
    }
  });
  runner.send(id, `Inspect the temporary screenshot at ${path}`);
  await runner.waitForIdle(id);
  expect(live).toBe(true);
  expect(await handlers["files.read"]({ threadId: id, path }, owner)).toMatchObject({ dataUrl: expect.stringMatching(/^data:image\/webp;base64,/) });
});

for (const method of ["files.read", "files.view"] as const) {
  const read = (path: string, id = threadId) => handlers[method]({ threadId: id, path }, owner);

  it(`${method} only serves the owner's exact recorded image until rewind`, async () => {
    const path = join(dir, method + " crop.png");
    writeFileSync(path, png);
    store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
      { kind: "tool", name: "read", toolId: "input", title: path, input: { path }, status: "done" },
    ] });
    await expect(read(path)).rejects.toThrow();
    const id = record(path);
    const expected = { kind: "image", dataUrl: "data:image/png;base64,iVBORw0KGgo=", path };
    expect(await read(dir + sep + "." + path.slice(dir.length))).toMatchObject(expected);
    if (method === "files.view") expect(await read(pathToFileURL(path).href)).toEqual({ ...expected, size: png.length, canOpen: false });
    await expect(read(path, other)).rejects.toThrow();
    await expect(handlers[method]({ threadId, path }, { device: "phone" })).rejects.toMatchObject({ code: "unauthorized" });
    await expect(read(cwd + sep + ".." + path.slice(dir.length))).rejects.toThrow();
    store.removeMessages(threadId, [id], []);
    await expect(read(path)).rejects.toThrow();
  });

  it(`${method} rechecks type, size and existence on every request`, async () => {
    const path = join(dir, method + ".png");
    record(path);
    writeFileSync(path, Buffer.concat([png, Buffer.alloc(MAX_IMAGE_BYTES - png.length)]));
    expect(await read(path)).toMatchObject({ size: MAX_IMAGE_BYTES });
    writeFileSync(path, Buffer.concat([png, Buffer.alloc(MAX_IMAGE_BYTES)]));
    await expect(read(path)).rejects.toThrow();
    writeFileSync(path, "<svg/>");
    await expect(read(path)).rejects.toThrow();
    rmSync(path);
    await expect(read(path)).rejects.toThrow();
    const svg = path + ".svg";
    writeFileSync(svg, "<svg/>");
    record(svg);
    await expect(read(svg)).rejects.toThrow();
  });

  it(`${method} rejects links in any component`, async () => {
    const target = join(dir, method + "-target.png");
    writeFileSync(target, png);
    const parent = join(dir, method + "-parent");
    symlinkSync(dir, parent, "junction");
    const alias = join(parent, method + "-target.png");
    record(alias);
    await expect(read(alias)).rejects.toThrow();
    if (canLinkFiles) {
      const link = join(dir, method + "-link.png");
      record(link);
      symlinkSync(target, link);
      await expect(read(link)).rejects.toThrow();
    }
  });
}
