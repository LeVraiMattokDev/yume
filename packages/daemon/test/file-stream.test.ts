import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fileType } from "@yume/protocol";
import { FileStreams } from "../src/file-stream.ts";
import { systemCommand } from "../src/file-system.ts";
import { canLinkFiles } from "./fixtures/links.ts";

const dir = mkdtempSync(join(tmpdir(), "yume-stream-"));
const cwd = join(dir, "worktree");
const attachments = join(dir, "attachments", "one");
const movie = join(cwd, "my clip.MP4");
const secret = join(dir, "outside.mp4");
const session = {};
const streams = new FileStreams(() => ({ cwd, attachments }));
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
    expect(await view(path)).toEqual({ path: "my clip.MP4", kind: "video", size: 10, ticket: expect.any(String) });
  }
  expect(await (await fetch(await link(join(attachments, "clip.mp4")))).text()).toBe("attachment");
  expect(await view("code.ts")).toMatchObject({ kind: "text", content: "export {};" });
  for (const name of ["unknown", "empty.zip"]) expect(await view(name)).toMatchObject({ kind: "binary" });
});

it("rejects traversal, foreign URLs, sibling attachments and directories", async () => {
  for (const path of ["../outside.mp4", secret, ".", "file:///etc/passwd", "file://host/clip.mp4",
    pathToFileURL(cwd).href + "/%2e%2e/outside.mp4", join(dir, "attachments", "two", "clip.mp4")]) {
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
  expect(systemCommand("run.cmd", "open", false, "win32")[0]).toBe("OpenWith.exe");
  expect(systemCommand("run.command", "open", false, "darwin")[1]).toEqual(["-t", "run.command"]);
});
