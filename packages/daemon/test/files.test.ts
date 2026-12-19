import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addressAllowed, frameRefusal, MAX_REDIRECTS, probePage } from "../src/browser.ts";
import { confine, isBinary, listFolder, MAX_TEXT_BYTES, readPreview } from "../src/files.ts";

describe("files of a thread's folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-files-"));
  const root = join(dir, "project");
  const secret = join(dir, "secret.txt");

  beforeAll(() => {
    mkdirSync(join(root, "src", "lib"), { recursive: true });
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(root, "README.md"), "# Yume\n");
    writeFileSync(join(root, "file10.ts"), "export const ten = 10;\n");
    writeFileSync(join(root, "file2.ts"), "export const two = 2;\n");
    writeFileSync(join(root, "src", "lib", "a.ts"), "export {};\n");
    writeFileSync(join(root, "..data.txt"), "dots in the name, not a parent\n");
    writeFileSync(join(root, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    writeFileSync(join(root, "app.bin"), Buffer.from([1, 2, 0, 4, 5]));
    writeFileSync(join(root, "big.log"), `${"é".repeat(MAX_TEXT_BYTES / 2)}tail`);
    writeFileSync(secret, "top secret\n");
    symlinkSync(secret, join(root, "escape.txt"));
    symlinkSync(dir, join(root, "parent"));
    symlinkSync(join(root, "src"), join(root, "src-link"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("lists folders first, in natural order, without .git", async () => {
    const listing = await listFolder(root, "");
    expect(listing.path).toBe("");
    expect(listing.truncated).toBe(false);
    expect(listing.entries.map((e) => `${e.kind}:${e.name}`)).toEqual([
      "dir:src",
      "dir:src-link",
      "file:..data.txt",
      "file:app.bin",
      "file:big.log",
      "outside:escape.txt",
      "file:file2.ts",
      "file:file10.ts",
      "file:logo.png",
      "outside:parent",
      "file:README.md",
    ]);
    expect(listing.entries.find((e) => e.name === "README.md")).toMatchObject({ path: "README.md", size: 7 });
    expect((await listFolder(root, "src/lib")).entries).toEqual([{ name: "a.ts", path: "src/lib/a.ts", kind: "file", size: 11 }]);
    expect((await listFolder(root, "src\\lib")).path).toBe("src/lib");
  });

  it("refuses every way out of the folder", async () => {
    for (const path of ["..", "../secret.txt", "src/../../secret.txt", "/etc/passwd", "C:\\Windows\\win.ini", "c:/x", "src/\0"]) {
      await expect(readPreview(root, path), path).rejects.toMatchObject({ code: "bad_request" });
    }
    // Links that lead outside: refused once resolved.
    await expect(readPreview(root, "escape.txt")).rejects.toMatchObject({ code: "bad_request" });
    await expect(listFolder(root, "parent")).rejects.toMatchObject({ code: "bad_request" });
    await expect(confine(root, "parent/secret.txt")).rejects.toMatchObject({ code: "bad_request" });
    // A link that stays inside is fine; a name starting with dots is not a parent.
    await expect(confine(root, "src-link/lib/a.ts")).resolves.toMatch(/a\.ts$/);
    await expect(readPreview(root, "..data.txt")).resolves.toMatchObject({ kind: "text" });
    await expect(readPreview(root, "missing.ts")).rejects.toMatchObject({ code: "not_found" });
    await expect(readPreview(root, "src")).rejects.toMatchObject({ code: "bad_request" });
    await expect(listFolder(root, "README.md")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("previews text, images and refuses binaries", async () => {
    expect(await readPreview(root, "file2.ts")).toEqual({ path: "file2.ts", size: 22, kind: "text", content: "export const two = 2;\n", truncated: false });
    const png = await readPreview(root, "logo.png");
    expect(png.kind).toBe("image");
    expect(png.dataUrl).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(await readPreview(root, "app.bin")).toEqual({ path: "app.bin", size: 5, kind: "binary" });
  });

  it("shows the start of a large file without a broken character", async () => {
    const big = await readPreview(root, "big.log");
    expect(big.kind).toBe("text");
    expect(big.truncated).toBe(true);
    expect(big.content!.endsWith("é")).toBe(true);
    expect(big.content).not.toContain("\uFFFD");
    expect(Buffer.byteLength(big.content!)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  });

  it("tells text from binary", () => {
    expect(isBinary(Buffer.from("plain text\nwith lines\t and tabs\r\n"))).toBe(false);
    expect(isBinary(Buffer.from("\x1b[32mgreen\x1b[0m"))).toBe(false);
    expect(isBinary(Buffer.from([0x48, 0x00, 0x49]))).toBe(true);
    expect(isBinary(Buffer.from([1, 2, 3, 4, 5, 6, 65]))).toBe(true);
    expect(isBinary(Buffer.alloc(0))).toBe(false);
  });
});

describe("browser probe", () => {
  let server: Server;
  let base = "";
  const local = { policy: "local" } as const;
  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = req.url ?? "/";
      if (url === "/deny") res.setHeader("X-Frame-Options", "DENY");
      if (url === "/csp") res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'self' https://example.com");
      if (url === "/open-csp") res.setHeader("Content-Security-Policy", "frame-ancestors *");
      const redirect: Record<string, string> = {
        "/r1": "/r2",
        "/r2": `${base}/deny`,
        "/metadata": "http://169.254.169.254/latest/meta-data/",
        "/mapped": "http://[::ffff:a9fe:a9fe]/",
        "/file": "file:///etc/passwd",
      };
      const loop = /^\/loop(\d+)$/.exec(url);
      const to = redirect[url] ?? (loop ? `/loop${Number(loop[1]) + 1}` : undefined);
      if (to) {
        res.writeHead(302, { location: to });
        res.end();
        return;
      }
      res.writeHead(url === "/missing" ? 404 : 200, { "content-type": "text/html" });
      res.end("<h1>hi</h1>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("allows a plain local page and reports its status", async () => {
    expect(await probePage(`${base}/`, local)).toEqual({ url: `${base}/`, status: "ok", httpStatus: 200 });
    expect(await probePage(`${base}/missing`, local)).toMatchObject({ status: "ok", httpStatus: 404 });
    expect(await probePage(`${base}/open-csp`, local)).toMatchObject({ status: "ok" });
  });

  it("sees the headers that refuse a frame", async () => {
    expect(await probePage(`${base}/deny`, local)).toMatchObject({ status: "blocked", reason: "x-frame-options: DENY" });
    expect(await probePage(`${base}/csp`, local)).toMatchObject({ status: "blocked", reason: "content-security-policy: frame-ancestors 'self' https://example.com" });
  });

  it("follows redirects by hand, and not forever", async () => {
    expect(await probePage(`${base}/r1`, local)).toEqual({ url: `${base}/deny`, status: "blocked", httpStatus: 200, reason: "x-frame-options: DENY" });
    expect(await probePage(`${base}/loop0`, local)).toMatchObject({ url: `${base}/loop${MAX_REDIRECTS}`, status: "unreachable", reason: "too many redirects" });
    expect(await probePage(`${base}/file`, local)).toMatchObject({ status: "unreachable", reason: "bad redirect" });
  });

  it("never reaches cloud metadata, not even through a redirect", async () => {
    for (const url of ["http://169.254.169.254/latest/meta-data/", "http://[fd00:ec2::254]/", "http://[::ffff:169.254.169.254]/", "http://0.0.0.0:80/", "http://[fe80::1]/"]) {
      await expect(probePage(url, local), url).rejects.toMatchObject({ code: "bad_request", message: "Address not allowed" });
    }
    await expect(probePage(`${base}/metadata`, local)).rejects.toMatchObject({ code: "bad_request" });
    await expect(probePage(`${base}/mapped`, local)).rejects.toMatchObject({ code: "bad_request" });
  });

  it("keeps a remote daemon away from its own machine and private networks", async () => {
    // The default policy is the strict one.
    for (const url of [`${base}/`, "http://10.0.0.1/", "http://192.168.1.1/", "http://[::1]/", "http://0x7f000001/", "http://100.100.100.100/"]) {
      await expect(probePage(url), url).rejects.toMatchObject({ code: "bad_request", message: "Address not allowed" });
    }
    // A name is checked once resolved, right before connecting.
    const port = (server.address() as AddressInfo).port;
    await expect(probePage(`http://localhost:${port}/`, { policy: "remote" })).rejects.toMatchObject({ code: "bad_request" });
    expect(await probePage(`http://localhost:${port}/`, local)).toMatchObject({ status: "ok" });
  });

  it("says when nothing answers, and only takes web addresses", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await probePage(`http://127.0.0.1:${port}/`, local)).toMatchObject({ status: "unreachable", reason: "ECONNREFUSED" });
    await expect(probePage("file:///etc/passwd")).rejects.toMatchObject({ code: "bad_request" });
    await expect(probePage("not a url")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("tells allowed addresses from refused ones", () => {
    for (const ip of ["169.254.169.254", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "fd00:ec2::254", "100.100.100.200", "0.0.0.0", "::", "fe80::1", "224.0.0.1", "255.255.255.255", "not an ip"]) {
      expect(addressAllowed(ip, "local"), ip).toBe(false);
    }
    for (const ip of ["127.0.0.1", "::1", "10.1.2.3", "172.20.0.1", "192.168.0.10", "100.101.102.103", "fd12::1", "::ffff:127.0.0.1"]) {
      expect(addressAllowed(ip, "local"), ip).toBe(true);
      expect(addressAllowed(ip, "remote"), ip).toBe(false);
    }
    for (const ip of ["93.184.215.14", "2606:4700::1111", "1.1.1.1"]) {
      expect(addressAllowed(ip, "remote"), ip).toBe(true);
    }
  });

  it("reads X-Frame-Options and frame-ancestors", () => {
    expect(frameRefusal(new Headers({ "x-frame-options": "SAMEORIGIN" }))).toBe("x-frame-options: SAMEORIGIN");
    expect(frameRefusal(new Headers({ "content-security-policy": "frame-ancestors 'none'" }))).toBe("content-security-policy: frame-ancestors 'none'");
    expect(frameRefusal(new Headers({ "content-security-policy": "script-src 'self'" }))).toBeNull();
    expect(frameRefusal(new Headers())).toBeNull();
  });
});
