import { redPng as png16 } from "./fixtures/images.ts";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { openDb } from "../src/db/index.ts";
import { FileStreams } from "../src/file-stream.ts";
import { MAX_IMAGE_BYTES, MAX_TEXT_BYTES } from "../src/files.ts";
import { CodexItemMapper } from "../src/providers/codex-app-server.ts";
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
const dataDir = join(dir, "custom-data");
mkdirSync(dataDir);
const cwd = join(dir, "project");
mkdirSync(cwd);
const { db, sqlite } = openDb(join(dir, "db.sqlite"));
const store = new Store(db);
const project = store.createProject({ name: "Project", path: cwd });
const thread = () => store.createThread({ projectId: project.id, providerId: "cursor", model: null, mode: "approval-required", effort: null, cwd, worktree: null, parentThreadId: null }).id;
const threadId = thread();
const other = thread();
const turns = new TurnRunner(store, new ProviderRegistry(), new EventBus(), { dataDir });
const roots = (id: string) => ({ cwd, dataDir, attachments: join(dataDir, "attachments", id) });
const handlers = fileHandlers(roots, new FileStreams(roots, { allowedOrigins: [], publicUrl: null }), "local", (id, path) => turns.hasFileReference(id, path));
const owner = { device: null };
const png = Buffer.from("iVBORw0KGgo=", "base64");

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function record(path: string) {
  const message = store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [] });
  const assembler = new MessageAssembler(message, () => {}, (sources) => storeToolImages(sources, cwd, dataDir, threadId));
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
  const runner = new TurnRunner(store, registry, bus, { dataDir });
  const id = store.createThread({ projectId: project.id, providerId: "mock", model: "cloud", mode: "full-access", effort: null, cwd, worktree: null, parentThreadId: null }).id;
  let live = false;
  bus.on("event", (event) => {
    if (event.type === "message.part" && event.part.kind === "tool" && event.part.status === "done") {
      live = runner.hasFileReference(id, path);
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
      { kind: "tool", name: "shell", toolId: "input", title: path, input: { command: path }, status: "done" },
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

it("rejects free tool output and accepts structured read and write targets", async () => {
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
    await expect(view("~/report.txt")).rejects.toThrow();
    store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
      { kind: "tool", name: "Read", toolId: "read", title: "Read", input: { path: "~/./report.txt" }, status: "done" },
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

it("rejects paths even in serialized tool results", async () => {
  const path = join(dir, "generated file.txt");
  const hidden = join(dir, "hidden.txt");
  writeFileSync(path, "generated");
  writeFileSync(hidden, "hidden");
  const output = JSON.stringify({ result: [{ path }, { url: "https://example.org" + hidden }] });
  store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
    { kind: "tool", name: "render", toolId: "render", title: "Render", status: "done", output },
  ] });
  await expect(view(path)).rejects.toThrow();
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

it("trusts user attachments but ignores user prose, web inputs, commands and written content", async () => {
  const path = join(dir, "injected.txt");
  writeFileSync(path, "private");
  store.insertMessage({ threadId, turnId: null, role: "user", state: "complete", parts: [{ kind: "text", text: path }] });
  store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
    { kind: "tool", name: "WebFetch", category: "web", title: path, toolId: "web", status: "done", input: { path, url: path }, output: path },
    { kind: "tool", name: "shell", title: path, toolId: "run", status: "done", input: { command: path, path } },
    { kind: "tool", name: "Write", title: path, toolId: "write", status: "done", input: { file_path: join(dir, "other.txt"), content: path } },
  ] });
  await expect(view(path)).rejects.toThrow();
  store.insertMessage({ threadId, turnId: null, role: "user", state: "complete", parts: [
    { kind: "attachment", path, name: "injected.txt", size: 7, mime: "text/plain" },
  ] });
  expect(await view(path)).toMatchObject({ kind: "text", content: "private" });
});

it("refuses sensitive paths even for an owner with exact references", async () => {
  launch.mockClear();
  for (const name of [
    ".ssh/photo.png", ".gnupg/test.txt", ".aws/credentials", ".config/gh/hosts.yml", ".yume/token", "custom-data/tokens/token.txt",
    ".netrc", ".git-credentials", ".npmrc", ".pypirc", ".docker/config.json", ".kube/config",
    "id_ed25519.pub", "id_rsa-cert.pub", "id_ecdsa-cert", "id_dsa.bak", "id_ecdsa_sk.old", "id_ed25519_sk.pub.backup",
    ".env", ".env.production", "secret.PEM", "secret.key", "id_ed25519", ".local/share/keyrings/login.keyring",
    ".password-store/login.txt", "vault.kdbx", "KeePass/passwords.txt", "backup.1pux", ".config/1Password/data.json", "bitwarden_export.csv",
  ]) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, name.endsWith(".png") ? png : "sensitive");
    message(path);
    expect(turns.hasFileReference(threadId, path)).toBe(true);
    await expect(view(path)).rejects.toThrow();
    if (name.endsWith(".png")) await expect(handlers["files.read"]({ threadId, path }, owner)).rejects.toThrow();
    for (const action of ["open", "reveal"] as const) {
      await expect(handlers["files.system"]({ threadId, path, action }, owner)).rejects.toThrow();
    }
  }
  expect(launch).not.toHaveBeenCalled();
});

it("allows a referenced image with an unrelated id_ filename", async () => {
  const path = join(dir, "id_photo.png");
  writeFileSync(path, png);
  message(path);
  expect(await view(path)).toMatchObject({ kind: "image", path, canOpen: true });
  expect(await handlers["files.read"]({ threadId, path }, owner)).toMatchObject({ kind: "image", path });
});

it("caches exact paths per thread and invalidates on insert, edit, rewind and deletion", () => {
  const id = thread();
  const path = join(dir, "100%_real.txt");
  const changed = join(dir, "100XYreal.txt");
  const check = (file: string) => turns.hasFileReference(id, file);
  const scans = vi.spyOn(store, "listMessages");
  try {
    expect(check(path)).toBe(false);
    const saved = store.insertMessage({ threadId: id, turnId: null, role: "assistant", state: "complete", parts: [{ kind: "text", text: path }] });
    expect(check(path)).toBe(true);
    expect(check(changed)).toBe(false);
    expect(check(path)).toBe(true);
    expect(scans).toHaveBeenCalledTimes(2);
    store.saveMessage({ ...saved, parts: [{ kind: "text", text: changed }] });
    expect(check(path)).toBe(false);
    expect(check(changed)).toBe(true);
    expect(scans).toHaveBeenCalledTimes(3);
    store.removeMessages(id, [saved.id], []);
    expect(check(changed)).toBe(false);
    store.insertMessage({ threadId: id, turnId: null, role: "assistant", state: "complete", parts: [{ kind: "text", text: path }] });
    expect(check(path)).toBe(true);
    store.deleteThread(id);
    expect(check(path)).toBe(false);
  } finally {
    scans.mockRestore();
  }
});

it("drops a live reference as soon as a delta extends the filename", () => {
  const path = join(dir, "live.txt");
  const saved = store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [] });
  const live = new MessageAssembler(saved, () => {});
  live.apply({ type: "text.delta", text: path });
  expect(live.hasFile(path)).toBe(true);
  live.apply({ type: "text.delta", text: ".bak" });
  expect(live.hasFile(path)).toBe(false);
  expect(live.hasFile(path + ".bak")).toBe(true);
});

it("preserves a completed external ToolImage without relying on tool input or output", async () => {
  const path = join(dir, "preview.png");
  writeFileSync(path, png);
  store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
    { kind: "tool", name: "render", title: "Render", toolId: "image", status: "done", images: [{ kind: "external", path }] },
  ] });
  expect(await view(path)).toMatchObject({ kind: "image" });
});

it.each(["commandExecution", "imageView"])("shows a 16-bit PNG named .jpg from Codex %s", async (type) => {
  const path = join(mkdtempSync(join(dir, "codex-")), "v6f.jpg");
  const unrelated = join(dir, "unrelated.png");
  writeFileSync(path, png16);
  writeFileSync(unrelated, png);
  const message = store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [] });
  const assembler = new MessageAssembler(message, () => {}, (sources) => storeToolImages(sources, cwd, dataDir, threadId));
  const mapper = new CodexItemMapper(cwd, (e) => assembler.apply(e));
  mapper.notification("item/completed", { item: type === "imageView" ? { type, id: "image", path } : {
    type, id: "run", command: `cat ${path} && echo ${unrelated}`,
    commandActions: [{ type: "read", path }, { type: "unknown" }], aggregatedOutput: unrelated, exitCode: 0,
  } });
  expect(assembler.message.parts[0]).toMatchObject({ name: type === "imageView" ? "image_view" : "shell", images: [{ kind: "external", path }] });
  store.saveMessage(assembler.message);
  for (const method of ["files.read", "files.view"] as const) {
    const read = (path: string) => handlers[method]({ threadId, path }, owner);
    await expect(read(path)).resolves.toMatchObject({ kind: "image", dataUrl: "data:image/png;base64," + png16.toString("base64") });
    await expect(read(unrelated)).rejects.toThrow();
  }
});

it("uses JPEG bytes under a PNG name and never treats executable headers as AVIF", async () => {
  const path = join(dir, "wrong.png");
  record(path);
  writeFileSync(path, Buffer.from("ffd8ffe00010", "hex"));
  await expect(view(path)).resolves.toMatchObject({ dataUrl: "data:image/jpeg;base64,/9j/4AAQ" });
  writeFileSync(path, "MZ00ftypavif");
  await expect(view(path)).rejects.toThrow();
});

it("limits extensionless tool image references to raster bytes even after replacement", async () => {
  const path = join(dir, "generated");
  writeFileSync(path, png);
  store.insertMessage({ threadId, turnId: null, role: "assistant", state: "complete", parts: [
    { kind: "tool", name: "shell", title: "Run", toolId: "image", status: "done", images: storeToolImages([path], cwd, dataDir, threadId) },
  ] });
  await expect(view(path)).resolves.toMatchObject({ kind: "image" });
  writeFileSync(path, "private");
  await expect(view(path)).rejects.toThrow();
});

it.each([
  ["video", "clip.mp4", "\0\0\0\x18ftypisom"],
  ["audio", "voice.wav", "RIFF0000WAVE"],
])("allows the local owner to open a verified %s with a system app", async (kind, name, header) => {
  const path = join(dir, name);
  writeFileSync(path, header);
  message(path);
  expect(await view(path)).toMatchObject({ kind, canOpen: true });
  launch.mockClear();
  await handlers["files.system"]({ threadId, path, action: "open" }, owner);
  expect(launch).toHaveBeenCalledOnce();
});
