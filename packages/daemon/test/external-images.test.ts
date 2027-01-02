import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { FileStreams } from "../src/file-stream.ts";
import { MAX_IMAGE_BYTES, MAX_TEXT_BYTES } from "../src/files.ts";
import { CursorStreamParser } from "../src/providers/cursor.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { ProviderRegistry } from "../src/providers/registry.ts";
import { fileHandlers } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { storeToolImages } from "../src/tool-images.ts";
import { EventBus, MessageAssembler, TurnRunner } from "../src/turns.ts";
import { canLinkFiles } from "./fixtures/links.ts";

const launch = vi.hoisted(() => vi.fn((_command, _args, _options, done) => done(null)));
vi.mock("node:child_process", async (original) => ({ ...await original<typeof import("node:child_process")>(), execFile: launch }));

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
const handlers = fileHandlers(roots, new FileStreams(roots, { allowedOrigins: [], publicUrl: null }), "local", (id, path) => turns.hasFileReference(id, path));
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
      // The saved user prompt also names the file. Verify the live tool alone suffices.
      const saved = vi.spyOn(store, "fileMessages");
      live = runner.hasFileReference(id, path) && !saved.mock.calls.length;
      saved.mockRestore();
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
    if (method === "files.view") expect(await read(pathToFileURL(path).href)).toEqual({ ...expected, size: png.length, canOpen: true });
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

const view = (path: string, id = threadId) => handlers["files.view"]({ threadId: id, path }, owner);
function message(text: string) {
  return store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [{ kind: "text", text }] });
}

it("matches complete local destinations in this thread, including URL escapes and line numbers", async () => {
  const path = join(dir, "my clip.mp4");
  writeFileSync(path, "\0\0\0\x18ftypisom");
  const url = pathToFileURL(path).href;
  message(`[Watch the promo](${url}#L2)`);
  expect(await view(path)).toMatchObject({ kind: "video", canOpen: true, ticket: expect.any(String) });
  await expect(view(path, other)).rejects.toThrow();
  await expect(handlers["files.view"]({ threadId, path }, { device: "phone" })).rejects.toMatchObject({ code: "unauthorized" });
});

it("refuses longer paths, URL components, foreign file URLs and RPC-only references", async () => {
  launch.mockClear();
  const path = join(dir, "private.txt");
  writeFileSync(path, "private");
  message([`/prefix${path}`, path + ".bak", path + "/child", `https://host${path}`, `[remote](https://host/?q=${path})`,
    `https://host/(${path})`, `file://host${path}`, `"${path} more"`, `[another](${path}%20extra)`].join("\n"));
  await expect(view(path)).rejects.toThrow();
  const request = { threadId, path, output: path, action: "reveal" as const };
  await expect(handlers["files.system"](request, owner)).rejects.toThrow();
  expect(launch).not.toHaveBeenCalled();
});

it("recognizes home paths in completed tool results and write targets", async () => {
  vi.stubEnv("HOME", dir);
  vi.stubEnv("USERPROFILE", dir);
  try {
    const text = join(homedir(), "report.txt");
    const audio = join(dir, "audio.wav");
    writeFileSync(text, "hello");
    writeFileSync(audio, "RIFF0000WAVE");
    store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
      { kind: "tool", name: "shell", toolId: "result", title: "Run", status: "done", output: "Saved ~/./report.txt" },
      { kind: "tool", name: "Write", category: "edit", toolId: "write", title: "Write", input: { file_path: audio }, status: "done" },
    ] });
    expect(await view("~/report.txt")).toMatchObject({ path: text, kind: "text", content: "hello" });
    expect(await view(audio)).toMatchObject({ kind: "audio", ticket: expect.any(String) });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("checks external text, PDF and media before allowing preview or system actions", async () => {
  for (const ext of ["mp4", "wav", "pdf", "txt", "exe"]) {
    const path = join(dir, "invalid." + ext);
    message(path);
    await expect(view(path)).rejects.toThrow();
    writeFileSync(path, "MZ\0binary");
    await expect(view(path)).rejects.toThrow();
    await expect(handlers["files.system"]({ threadId, path, action: "open" }, owner)).rejects.toThrow();
    if (ext === "txt") {
      writeFileSync(path, "a".repeat(MAX_TEXT_BYTES + 1));
      await expect(view(path)).rejects.toThrow();
    }
    if (ext === "pdf") {
      writeFileSync(path, "%PDF-1.7");
      expect(await view(path)).toMatchObject({ kind: "pdf", ticket: expect.any(String) });
    }
  }
});

it("uses the local owner and document allowlist for system actions", async () => {
  launch.mockClear();
  const path = join(dir, "notes.md");
  writeFileSync(path, "notes");
  message(`Here is the report: ${path}`);
  const request = { threadId, path, action: "open" as const };
  expect(() => handlers["files.system"](request, { device: "paired" })).toThrow();
  await expect(handlers["files.system"]({ ...request, threadId: other }, owner)).rejects.toThrow();
  expect(launch).not.toHaveBeenCalled();
  await handlers["files.system"](request, owner);
  await handlers["files.system"]({ ...request, action: "reveal" }, owner);
  expect(launch).toHaveBeenCalledTimes(2);
  if (process.platform !== "win32") {
    chmodSync(path, 0o755);
    expect(await view(path)).toMatchObject({ canOpen: false });
    await expect(handlers["files.system"](request, owner)).rejects.toThrow();
  }
  const script = join(dir, "run.sh");
  message(script);
  writeFileSync(script, "#!/bin/sh");
  await expect(handlers["files.system"]({ ...request, path: script }, owner)).rejects.toThrow();
  expect(launch).toHaveBeenCalledTimes(2);
});

it("reads structured tool results without authorizing a path inside a web URL", async () => {
  const path = join(dir, "generated file.txt");
  const hidden = join(dir, "hidden.txt");
  writeFileSync(path, "generated");
  writeFileSync(hidden, "hidden");
  const output = JSON.stringify({ result: [{ path }, { url: "https://example.org" + hidden }] });
  store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
    { kind: "tool", name: "render", toolId: "render", title: "Render", status: "done", output },
  ] });
  expect(await view(path)).toMatchObject({ kind: "text", content: "generated" });
  await expect(view(hidden)).rejects.toThrow();
});

it("keeps attachments of another thread private even when mentioned", async () => {
  const folder = roots(other).attachments;
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "private.txt");
  writeFileSync(path, "hidden");
  message(path);
  await expect(view(path)).rejects.toThrow();
});

it("opens an absolute Markdown link in the viewer until the message is removed", async () => {
  const path = join(dir, "promo.mp4");
  writeFileSync(path, "\0\0\0\x18ftypisom");
  const { id } = message(`Here it is: **[Play video](${path} "Promo")**`);
  expect(await view(path)).toMatchObject({ kind: "video", canOpen: true });
  store.removeMessages(threadId, [id], []);
  await expect(view(path)).rejects.toThrow();
});
