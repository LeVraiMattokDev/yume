import { existsSync, readdirSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import * as attachments from "../src/attachments.ts";
import { MAX_IMAGE_BYTES, readPreview } from "../src/files.ts";
import { AcpUpdateMapper } from "../src/providers/acp.ts";
import { AgyStreamParser } from "../src/providers/antigravity.ts";
import { ClaudeStreamParser } from "../src/providers/claude-code.ts";
import { CodexItemMapper } from "../src/providers/codex-app-server.ts";
import { CodexJsonParser } from "../src/providers/codex.ts";
import { CursorStreamParser } from "../src/providers/cursor.ts";
import { GeminiStreamParser } from "../src/providers/gemini.ts";
import { readImages, imageResult } from "../src/providers/images.ts";
import type { ProviderEvent } from "../src/providers/types.ts";
import { storeToolImages } from "../src/tool-images.ts";
import { ThreadService, type ThreadServiceDeps } from "../src/threads.ts";
import { MessageAssembler } from "../src/turns.ts";

const dir = mkdtempSync(join(tmpdir(), "tool-images-"));
const cwd = join(dir, "project");
mkdirSync(cwd);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const save = (sources: string[]) => storeToolImages(sources, cwd, dir, "thread");
const data = "iVBORw0KGgo=";
const inline = `data:image/png;base64,${data}`;
const image = { type: "image", mimeType: "image/png", data };

it("creates the complete attachment path on the first read in an empty data directory", async () => {
  const root = mkdtempSync(join(dir, "fresh-"));
  expect(readdirSync(root)).toEqual([]);
  const [ref] = storeToolImages([inline], cwd, root, "first");
  if (ref?.kind !== "attachment") throw new Error("Missing attachment");
  expect(ref.path).toMatch(/^[\w-]{8}\/image\.png$/);
  expect(await readPreview(join(root, "attachments", "first"), ref.path)).toMatchObject({ dataUrl: inline });
});

it("stores an image when its attachment subfolder already exists", async () => {
  const root = join(dir, "attachments", "existing");
  const folder = join(root, "prepared");
  mkdirSync(folder, { recursive: true });
  const path = vi.spyOn(attachments, "attachmentPath").mockReturnValueOnce(join(folder, "image.png"));
  try {
    const [ref] = storeToolImages([inline], cwd, dir, "existing");
    expect(ref).toEqual({ kind: "attachment", path: "prepared/image.png" });
    expect(await readPreview(root, "prepared/image.png")).toMatchObject({ dataUrl: inline });
  } finally {
    path.mockRestore();
  }
});

it("removes tool images through thread deletion and drains the trash", async () => {
  const dataDir = mkdtempSync(join(dir, "delete-"));
  const id = "delete-me";
  const folder = join(dataDir, "attachments", id);
  expect(storeToolImages([inline], cwd, dataDir, id)).toMatchObject([{ kind: "attachment" }]);
  expect(existsSync(folder)).toBe(true);
  // Exercise the real deletion and trash, without a database, running turn or terminal.
  let deleted = false;
  const run = (_: string, work: () => unknown) => work();
  const service = new ThreadService({
    dataDir,
    store: {
      getThread: () => deleted ? undefined : { id, projectId: "project" },
      getProject: () => ({ path: join(dataDir, "missing-repo") }),
      deleteThread: () => { deleted = true; },
    },
    turns: { gate: { run }, pauseFor: (_: string, reason: string, work: () => unknown) => run(reason, work), forgetQueue: () => {} },
    terminals: { closeThread: () => {} },
    bus: { publish: () => {} },
  } as unknown as ThreadServiceDeps);
  await service.delete(id);
  expect(deleted).toBe(true);
  expect(existsSync(folder)).toBe(false);
  await expect.poll(() => readdirSync(join(dataDir, ".trash"))).toEqual([]);
});

it("keeps Codex MCP input metadata without copying returned images to the input", () => {
  const item = { type: "mcp_tool_call", id: "id", server: "test", tool: "inspect", arguments: { path: "one.jpg" } };
  const start = (content: unknown) => new CodexJsonParser().push(JSON.stringify({ type: "item.completed", item: { ...item, result: { content } } }))[0];
  expect(start("plain")).toMatchObject({ input: { ...item, result: { content: "plain" } } });
  expect(start([image])).toMatchObject({ input: item });
  expect(JSON.stringify(start([image]))).not.toContain(data);
});

it("keeps Claude text, nested content and JSON beside images", () => {
  const result = (content: unknown) => new ClaudeStreamParser().push(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content }] } }))[0];
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data } };
  expect(result("plain")).toMatchObject({ output: "plain" });
  expect(result({ answer: 42 })).toMatchObject({ output: '{"answer":42}' });
  expect(result([{ type: "text", text: "before" }, picture, { type: "text", text: "after" }])).toMatchObject({ imageSources: [inline], output: "before\nafter" });
  const mixed = result({ answer: 42, content: ["nested", picture, { type: "text", text: "caption" }] });
  expect(mixed).toMatchObject({ imageSources: [inline], output: expect.stringMatching(/42.*nested.*caption/) });
  if (mixed?.type === "tool.end") expect(mixed.output).not.toContain(data);
});

it("extracts image results from the CLI streams", () => {
  const events = [
    new ClaudeStreamParser().push(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }] }] } })),
    new GeminiStreamParser().push(JSON.stringify({ type: "tool_result", tool_id: "b", output: { inlineData: { mimeType: "image/png", data } } })),
    new CursorStreamParser().push(JSON.stringify({ type: "tool_call", subtype: "completed", call_id: "c", tool_call: { mcpToolCall: { result: { success: { content: [image] } } } } })),
    new AgyStreamParser().push(JSON.stringify({ event: "step_update", step_update: { step_type: "tool", state: "DONE", tool_output: [image] } })),
    new CodexJsonParser().push(JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", id: "d", result: { content: [image] } } })),
  ];
  for (const stream of events) {
    const end = stream.find((e) => e.type === "tool.end");
    expect(end?.imageSources).toEqual([inline]);
    expect(end?.output ?? "").not.toContain(data);
  }
});

it("keeps an ACP image across a status-only completion and uses locations for path-only reads", () => {
  const events: ProviderEvent[] = [];
  const acp = new AcpUpdateMapper(cwd, (e) => events.push(e));
  acp.apply({ sessionUpdate: "tool_call", toolCallId: "a", kind: "read", locations: [{ path: "one.jpg" }], status: "completed" });
  acp.apply({ sessionUpdate: "tool_call", toolCallId: "b", kind: "execute", content: [{ type: "content", content: image }] });
  acp.apply({ sessionUpdate: "tool_call_update", toolCallId: "b", status: "completed" });
  expect(events.filter((e) => e.type === "tool.end").map((e) => e.imageSources)).toEqual([["one.jpg"], [inline]]);
});

it("publishes Codex paths and MCP attachment references without the image bytes", async () => {
  const message = { id: "msg", threadId: "thread", turnId: "turn", role: "assistant" as const, parts: [], state: "streaming" as const, createdAt: 0, updatedAt: 0 };
  const parts: unknown[] = [];
  const assembler = new MessageAssembler(message, (e) => parts.push(e), save);
  const mapper = new CodexItemMapper(cwd, (e) => assembler.apply(e));
  mapper.notification("item/completed", { item: { type: "imageView", id: "a", path: join(cwd, "one.jpg") } });
  mapper.notification("item/completed", { item: { type: "mcpToolCall", id: "b", result: { content: [image, { type: "text", text: "ok" }] } } });
  expect(assembler.message.parts[0]).toMatchObject({ images: [{ kind: "project", path: "one.jpg" }] });
  expect(JSON.stringify(parts)).not.toContain(data);
  const step = assembler.message.parts[1];
  expect(step).toMatchObject({ output: "ok", images: [{ kind: "attachment" }] });
  const ref = step?.kind === "tool" && step.images?.[0];
  if (!ref || ref.kind !== "attachment") throw new Error("Missing attachment");
  const root = join(dir, "attachments/thread");
  expect(save([join(root, ref.path)])).toEqual([ref]);
  expect(await readPreview(root, ref.path)).toMatchObject({ dataUrl: inline });
});

it("limits inline images and rejects traversal, other threads, invalid data and unsupported schemes", () => {
  const rejected = ["../secret.png", join(dir, "attachments/other/secret.png"), "a/../secret.png", "data:image/png;base64,!", "data:image/svg+xml;base64,AAAA", "javascript:alert(1)", "data:image/png;base64," + Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64")];
  expect(save(rejected)).toEqual(rejected.map(() => ({ kind: "unavailable" })));
  expect(imageResult([{ type: "text", text: "before" }, image, { type: "text", text: "after" }])).toEqual({ imageSources: [inline], output: "before\nafter" });
  expect(readImages({ file_path: "photo.png", paths: ["photo.png", "file.webp"] })).toEqual(["photo.png", "file.webp"]);
  expect(readImages({ path: "notes.md", command: "cat secret.png" })).toBeUndefined();
  expect(imageResult([{ type: "text", text: inline }])).toBeUndefined();
  expect(save(["https://example.org/photo.png"])).toEqual([{ kind: "remote", url: "https://example.org/photo.png" }]);
  expect(save(Array(10).fill("one.png"))).toHaveLength(8);
});

it("uses the guarded preview reader for missing, oversized and escaping paths", async () => {
  symlinkSync(dir, join(cwd, "escape"), "junction");
  writeFileSync(join(dir, "secret.png"), "private");
  writeFileSync(join(cwd, "large.png"), Buffer.alloc(MAX_IMAGE_BYTES + 1));
  await expect(readPreview(cwd, "escape/secret.png")).rejects.toThrow("outside");
  await expect(readPreview(cwd, "deleted.png")).rejects.toThrow("not found");
  expect(await readPreview(cwd, "large.png")).toMatchObject({ kind: "large" });
});

it("keeps structured Codex Run images out of the command input and preserves text", () => {
  const item = { type: "command_execution", id: "run", command: "render", aggregated_output: [{ type: "text", text: "done" }, image] };
  const events = new CodexJsonParser().push(JSON.stringify({ type: "item.completed", item }));
  expect(events[1]).toMatchObject({ type: "tool.end", output: "done", imageSources: [inline] });
  expect(JSON.stringify(events[0])).not.toContain(data);
});

it("sniffs project and inline images and rejects disguised text", async () => {
  writeFileSync(join(cwd, "wrong.jpg"), Buffer.from(data, "base64"));
  expect(await readPreview(cwd, "wrong.jpg")).toMatchObject({ dataUrl: inline });
  expect(save([`data:image/jpeg;base64,${data}`])[0]).toMatchObject({ kind: "attachment", path: expect.stringMatching(/\.png$/) });
  expect(save(["data:image/png;base64,SGVsbG8="])).toEqual([{ kind: "unavailable" }]);
});
