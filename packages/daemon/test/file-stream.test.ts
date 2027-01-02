import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fileType } from "@yume/protocol";
import { fileHandlers } from "../src/server.ts";
import { FileStreams } from "../src/file-stream.ts";
import { systemCommand } from "../src/file-system.ts";
import { canLinkFiles } from "./fixtures/links.ts";

const dir = mkdtempSync(join(tmpdir(), "yume-stream-"));
const cwd = join(dir, "worktree");
const dataDir = join(dir, "data");
const attachments = join(dataDir, "attachments", "one");
const movie = join(cwd, "my clip.MP4");
const secret = join(dir, "outside.mp4");
const session = {};
const streams = new FileStreams(() => ({ cwd, attachments, dataDir }), {
  allowedOrigins: ["http://localhost:1420", "https://app.example:8443", "https://*.example", "https://invalid.example; script-src *"],
  publicUrl: "https://public.example/prefix",
});
const ancestors = "frame-ancestors 'self' tauri://localhost http://tauri.localhost https://tauri.localhost http://localhost:1420 https://app.example:8443 https://public.example";
const view = (path: string) => streams.view(session, "one", path);
const server = createServer((req, res) => void streams.serve(req.url!.slice(1), req, res));
let origin: string;
async function link(path = movie) {
  const file = await view(path);
  if (!("ticket" in file)) throw new Error("Missing ticket");
  return origin + file.ticket;
}

beforeAll(async () => {
  mkdirSync(cwd);
  mkdirSync(attachments, { recursive: true });
  writeFileSync(movie, "0123456789");
  writeFileSync(secret, "secret");
  writeFileSync(join(attachments, "clip.mp4"), "attachment");
  writeFileSync(join(cwd, "code.ts"), "export {};");
  writeFileSync(join(cwd, "unknown"), Buffer.from([0, 1]));
  writeFileSync(join(cwd, "empty.zip"), "");
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/";
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

it("resolves paths and file URLs within the worktree and the thread's attachments", async () => {
  for (const path of ["my clip.MP4", movie, pathToFileURL(movie).href + "#L3"]) {
    expect(await view(path)).toEqual({ path: "my clip.MP4", kind: "video", size: 10, canOpen: true, ticket: expect.any(String) });
  }
  expect(await (await fetch(await link(join(attachments, "clip.mp4")))).text()).toBe("attachment");
  expect(await view("code.ts")).toMatchObject({ kind: "text", content: "export {};" });
  for (const name of ["unknown", "empty.zip"]) expect(await view(name)).toMatchObject({ kind: "binary" });
});

it("rejects traversal, foreign URLs, sibling attachments and directories", async () => {
  for (const path of ["../outside.mp4", secret, ".", "file:///etc/passwd", "file://host/clip.mp4",
    pathToFileURL(cwd).href + "/%2e%2e/outside.mp4", join(dataDir, "attachments", "two", "clip.mp4")]) {
    await expect(view(path)).rejects.toMatchObject({ code: "bad_request" });
  }
});

it.skipIf(!canLinkFiles)("rejects a symlink escape before issuing a ticket and again on seek", async () => {
  const path = join(cwd, "changed.mp4");
  writeFileSync(path, "safe");
  const url = await link(path);
  rmSync(path);
  symlinkSync(secret, path);
  await expect(view(path)).rejects.toMatchObject({ code: "bad_request" });
  expect((await fetch(url)).status).toBe(404);
});

it("requires a live session capability and never accepts a path in its place", async () => {
  const owner = {};
  const grant = await streams.view(owner, "one", movie);
  if (!("ticket" in grant)) throw new Error("Missing ticket");
  const url = origin + grant.ticket;
  for (const target of [origin, origin + "code.ts", url + "a"]) expect((await fetch(target)).status).toBe(401);
  expect((await fetch(url, { method: "POST" })).status).toBe(405);
  streams.revoke(owner);
  await expect(streams.view(owner, "one", movie)).rejects.toThrow("Session closed");
  expect((await fetch(url)).status).toBe(401);
});

it("streams full bodies, metadata and single ranges, including suffixes", async () => {
  const url = await link();
  const head = await fetch(url, { method: "HEAD" });
  expect(head.headers.get("content-type")).toBe("video/mp4");
  expect(head.headers.get("accept-ranges")).toBe("bytes");
  expect(head.headers.get("content-length")).toBe("10");
  expect(head.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await head.text()).toBe("");
  expect(await (await fetch(url)).text()).toBe("0123456789");
  for (const [range, content, body] of [["2-4", "2-4", "234"], ["8-", "8-9", "89"], ["-3", "7-9", "789"], ["7-42", "7-9", "789"]] as const) {
    const res = await fetch(url, { headers: { Range: "bytes=" + range } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes " + content + "/10");
    expect(await res.text()).toBe(body);
  }
  for (const range of ["10-", "4-2", "-0", "-", "0-2,4-6"]) {
    const res = await fetch(url, { headers: { Range: "bytes=" + range } });
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */10");
  }
});

it("limits inline types and keeps shell characters literal in OS arguments", () => {
  expect(fileType("a.svg")?.mime).toBe("image/svg+xml");
  expect(fileType("a.opus")?.mime).toBe("audio/ogg");
  expect(fileType("a.pdf")?.mime).toBe("application/pdf");
  expect(fileType("a.html")).toBeNull();
  const path = "/work/a $(literal).zip";
  expect(systemCommand(path, "open", false, "linux")).toEqual(["gio", ["open", path]]);
  expect(systemCommand(path, "reveal", false, "linux")).toEqual(["xdg-open", ["/work"]]);
  expect(() => systemCommand("/work/run.sh", "open", true, "linux")).toThrow();
});

it.each(["linux", "darwin", "win32"] as const)("refuses unsafe handlers without relying on execute permissions on %s", (platform) => {
  const extensions = "jar exe msi sh AppImage deb rpm bat cmd desktop ps1 vbs com scr pif html htm py pl rb dmg pkg apk run bin elf so dll command svg unknown";
  for (const ext of extensions.split(" ")) {
    const path = "/work/name." + ext;
    expect(() => systemCommand(path, "open", false, platform), ext).toThrow();
    expect(() => systemCommand(path, "reveal", true, platform)).not.toThrow();
  }
  if (platform !== "win32") expect(() => systemCommand("/work/movie.mp4", "open", true, platform)).toThrow();
});

it("passes Windows Explorer one verbatim selection argument", () => {
  const path = String.raw`C:\Some folder\a,b.exe`;
  expect(systemCommand(path, "reveal", false, "win32")).toEqual(["explorer.exe", [`/select,"${path}"`], { windowsVerbatimArguments: true }]);
});

it("allows paired reads and views but restricts system actions to local owners", async () => {
  const roots = () => ({ cwd, attachments, dataDir });
  const local = fileHandlers(roots, streams, "local", () => false);
  const paired = { device: "phone" };
  const request = { threadId: "one", path: "code.ts", action: "open" as const };
  expect(await local["files.read"](request, paired)).toMatchObject({ kind: "text" });
  expect(await local["files.view"](request, paired)).toMatchObject({ kind: "text", canOpen: false });
  expect(() => local["files.system"](request, paired)).toThrow(/Only from the computer/);
  expect(() => fileHandlers(roots, streams, "remote", () => false)["files.system"](request, { device: null })).toThrow(/running Yume/);
  await expect(local["files.system"](request, { device: null })).rejects.toThrow(/cannot be opened/);
});

it("rejects a ticket while its file is still being opened", async () => {
  const client = {};
  const pending = streams.view(client, "one", movie);
  streams.revoke(client);
  await expect(pending).rejects.toThrow("Session closed");
});

it("sandboxes direct SVG navigation and restricts the PDF route to PDF grants", async () => {
  writeFileSync(join(cwd, "image.svg"), "<svg><script>alert(1)</script></svg>");
  writeFileSync(join(cwd, "doc.pdf"), "%PDF-1.7");
  const svg = await link("image.svg");
  const response = await fetch(svg);
  expect(response.headers.get("content-type")).toBe("image/svg+xml");
  expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'");
  expect((await fetch(svg.replace(origin, origin + "pdf/"))).status).toBe(401);
  const pdf = await link("doc.pdf");
  expect((await fetch(pdf)).status).toBe(401);
  const embedded = await fetch(pdf.replace(origin, origin + "pdf/"), { headers: { Range: "bytes=0-3" } });
  expect(embedded.headers.get("content-type")).toBe("application/pdf");
  expect(embedded.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await embedded.text()).toBe("%PDF");
});

it("serves only script-free, same-origin media frames for live tickets", async () => {
  for (const [file, tag, directive] of [
    ["my clip.MP4", "video", "media-src"],
    ["sound.mp3", "audio", "media-src"],
    ["photo.png", "img", "img-src"],
    ["paper.pdf", "object", "object-src"],
  ] as const) {
    // A JPEG under a PNG name keeps the same range fixture after its signature.
    if (tag !== "video") writeFileSync(join(cwd, file), tag === "img" ? Buffer.from("ffd8ff33343536373839", "hex") : "0123456789");
    const client = {};
    const result = await streams.view(client, "one", file);
    if (!("ticket" in result)) throw new Error("Missing ticket");
    const url = origin + "frame/" + result.ticket;
    const response = await fetch(url);
    const policy = response.headers.get("content-security-policy")!;
    expect(policy).toContain("default-src 'none'; " + directive + " 'self'");
    expect(policy.split("; ")).toContain(ancestors);
    expect(policy).not.toContain("*");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain("<" + tag + " ");
    expect(html).not.toMatch(/<script|https?:/);
    expect(html).not.toContain(file);
    const relative = /(?:src|data)="([^"]+)"/.exec(html)![1]!;
    const range = await fetch(new URL(relative, url), { headers: { Range: "bytes=3-5" } });
    expect(range.status).toBe(206);
    if (tag === "img") expect(range.headers.get("content-type")).toBe("image/jpeg");
    expect(range.headers.get("content-security-policy")!.split("; ")).toContain(tag === "object" ? ancestors : "frame-ancestors 'none'");
    expect(await range.text()).toBe("345");
    streams.revoke(client);
    expect((await fetch(url)).status).toBe(401);
  }
});

it.each(["text/plain", "text/html", "application/zip", "application/pdfx", "video/"])(
  "rejects a live grant for %s at the frame endpoint",
  async (mime) => {
    // Simulate a future grant type without allowing the normal minting path to issue it.
    const file = await view(movie);
    if (!("ticket" in file)) throw new Error("Missing ticket");
    streams["grants"].get(file.ticket)!.mime = mime;
    const response = await fetch(origin + "frame/" + file.ticket);
    expect(response.status).toBe(415);
    expect(await response.text()).toBe("");
  },
);

it("rechecks external authorization, signature and symlinks for every range", async () => {
  const path = join(dir, "promo.mp4");
  const real = realpathSync(dir);
  const target = join(real, "promo.mp4");
  const bytes = "\0\0\0\x18ftypisom0123456789";
  writeFileSync(path, bytes);
  let referenced = true;
  const handlers = fileHandlers(() => ({ cwd, attachments, dataDir }), streams, "local",
    (id, file) => referenced && id === "one" && file === target);
  const result = await handlers["files.view"]({ threadId: "one", path: target }, { device: null });
  if (!("ticket" in result)) throw new Error("Missing ticket");
  const seek = () => fetch(origin + result.ticket, { headers: { Range: "bytes=12-14" } });
  const range = await seek();
  expect(range.status).toBe(206);
  expect(await range.text()).toBe("012");
  referenced = false;
  expect((await seek()).status).toBe(404);
  referenced = true;
  writeFileSync(path, "not a movie");
  expect((await seek()).status).toBe(404);
  rmSync(path);
  if (canLinkFiles) {
    const replacement = join(dir, "replacement.mp4");
    writeFileSync(replacement, bytes);
    symlinkSync(replacement, path);
  }
  expect((await seek()).status).toBe(404);
});

it("rechecks the configured data directory's real path on an external seek", async () => {
  const folder = join(realpathSync(dir), "outside");
  mkdirSync(folder);
  const path = join(folder, "movie.mp4");
  writeFileSync(path, "\0\0\0\x18ftypisom0123456789");
  const file = await streams.view({}, "one", path, () => true);
  if (!("ticket" in file)) throw new Error("Missing ticket");
  const backup = dataDir + "-backup";
  renameSync(dataDir, backup);
  try {
    symlinkSync(folder, dataDir, "junction");
    const response = await fetch(origin + file.ticket, { headers: { Range: "bytes=1-2" } });
    expect(response.status).toBe(404);
  } finally {
    rmSync(dataDir, { force: true });
    renameSync(backup, dataDir);
  }
});
