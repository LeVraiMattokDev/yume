import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { serveWeb } from "../src/web.ts";

it("forbids objects on the web app even when a client supplies an arbitrary Host", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-web-csp-"));
  const server = createServer((req, res) => {
    req.headers.host = "untrusted.example";
    serveWeb(dir, "/", req, res);
  });
  try {
    writeFileSync(join(dir, "index.html"), "<!doctype html>");
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const response = await fetch("http://127.0.0.1:" + (server.address() as AddressInfo).port);
    const policy = response.headers.get("content-security-policy")!;
    expect(policy.split("; ")).toContain("object-src 'none'");
    expect(policy).not.toContain("untrusted.example");
    expect(await response.text()).toBe("<!doctype html>");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
