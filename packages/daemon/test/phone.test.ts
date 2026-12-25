import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { formatPairingCode } from "@yume/protocol";
import { Pairing, PAIRING_TRIES, PAIRING_TTL_MS } from "../src/pairing.ts";
import { servedAddress, type ServeStatus } from "../src/tailscale.ts";
import { startDaemon, TOKEN, until, type TestDaemon } from "./fixtures/daemon.ts";

const HOST = "my-pc.tail1234.ts.net";

/** `tailscale serve` in front of `port`, with more handlers or Funnel on demand. */
const serving = (port: number, host = `${HOST}:443`, funnel = false): ServeStatus => ({
  Web: { [host]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } },
  AllowFunnel: funnel ? { [host]: true } : undefined,
});

describe("what tailscale serve publishes", () => {
  it("gives the HTTPS address that leads to the daemon", () => {
    expect(servedAddress(serving(7420), 7420)).toEqual({ url: `https://${HOST}`, problem: null });
    expect(servedAddress(serving(7420, `${HOST}:8443`), 7420)).toEqual({ url: `https://${HOST}:8443`, problem: null });
    expect(servedAddress({ Foreground: { abc: serving(7420) } }, 7420).url).toBe(`https://${HOST}`);
    const both = { Web: { ...serving(7420, `${HOST}:8443`).Web, ...serving(7420).Web } };
    expect(servedAddress(both, 7420).url).toBe(`https://${HOST}`);
  });

  it("ignores other services, and never gives a public address", () => {
    expect(servedAddress(serving(9120), 7420)).toEqual({ url: null, problem: "not-served" });
    expect(servedAddress({}, 7420)).toEqual({ url: null, problem: "not-served" });
    expect(servedAddress({ Web: { [`${HOST}:443`]: { Handlers: { "/mcp": { Proxy: "http://127.0.0.1:7420" } } } } }, 7420).problem).toBe("not-served");
    expect(servedAddress({ Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: "http://192.168.1.5:7420" } } } } }, 7420).problem).toBe("not-served");
    expect(servedAddress(serving(7420, `${HOST}:443`, true), 7420)).toEqual({ url: null, problem: "funnel" });
    const mixed: ServeStatus = { Web: { ...serving(7420).Web, ...serving(7420, `${HOST}:8443`).Web }, AllowFunnel: { [`${HOST}:443`]: true } };
    expect(servedAddress(mixed, 7420).url).toBe(`https://${HOST}:8443`);
  });
});

describe("pairing code", () => {
  it("is good once, however it is typed", () => {
    const pairing = new Pairing();
    const { code } = pairing.start();
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(pairing.claim(` ${formatPairingCode(code).toLowerCase()} `)).toBe(true);
    expect(pairing.claim(code)).toBe(false);
  });

  it("expires, is replaced by the next one and is withdrawn after wrong guesses", () => {
    let now = 0;
    const pairing = new Pairing(() => now);
    const first = pairing.start();
    now = PAIRING_TTL_MS + 1;
    expect(pairing.claim(first.code)).toBe(false);

    const old = pairing.start();
    const next = pairing.start();
    expect(pairing.claim(old.code)).toBe(false);
    for (let i = 2; i < PAIRING_TRIES; i++) pairing.claim("WRONG");
    expect(pairing.claim(next.code)).toBe(true);

    const last = pairing.start();
    for (let i = 0; i < PAIRING_TRIES; i++) pairing.claim("WRONG");
    expect(pairing.claim(last.code)).toBe(false);
  });
});

describe("a phone", () => {
  let daemon: TestDaemon;
  const webDir = mkdtempSync(join(tmpdir(), "yume-web-"));

  beforeAll(async () => {
    mkdirSync(join(webDir, "assets"));
    writeFileSync(join(webDir, "index.html"), "<title>Yume</title>");
    writeFileSync(join(webDir, "assets", "app.js"), "export {};");
    writeFileSync(join(webDir, "notes.txt"), "not part of the app");
    writeFileSync(join(webDir, "..", "yume-outside.json"), "{}");
    daemon = await startDaemon({ webDir, serveStatus: async () => serving(daemon.port) });
  });

  afterAll(async () => {
    await daemon.stop();
    rmSync(webDir, { recursive: true, force: true });
    rmSync(join(webDir, "..", "yume-outside.json"), { force: true });
  });

  /** A raw request: `fetch` would tidy the path and choose the Host. */
  const ask = (path: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: daemon.port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      });
      req.on("error", reject);
      req.end(body);
    });

  /** Whether the WebSocket opens for a page of `origin` that reached the daemon as `host`. */
  const opens = (headers: Record<string, string>) =>
    new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/ws`, { headers });
      ws.on("open", () => (ws.close(), resolve(true)));
      ws.on("error", () => resolve(false));
    });

  const pair = (body: unknown, headers: Record<string, string> = {}) =>
    ask("/pair", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  it("gets the built app, its scripts cached and its page not", async () => {
    const page = await ask("/");
    expect(page).toMatchObject({ status: 200, body: "<title>Yume</title>" });
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    const script = await ask("/assets/app.js");
    expect(script.headers["cache-control"]).toContain("immutable");
  });

  it("gets it compressed when it can read that", async () => {
    const script = await fetch(`http://127.0.0.1:${daemon.port}/assets/app.js`);
    expect(script.headers.get("content-encoding")).toBe("gzip");
    expect(await script.text()).toBe("export {};");
    expect(await ask("/assets/app.js")).toMatchObject({ body: "export {};", headers: { vary: "accept-encoding" } });
  });

  it("gets nothing outside of it, nor other kinds of files", async () => {
    for (const path of ["/../yume-outside.json", "/%2e%2e%2fyume-outside.json", "/assets/..%5c..%5cyume-outside.json", "/notes.txt", "/assets", "/%", "/%00.js"]) {
      expect((await ask(path)).status, path).toBe(404);
    }
    expect((await ask("/", { method: "POST" })).status).toBe(404);
  });

  it("gets nothing through Funnel", async () => {
    const headers = { "tailscale-funnel-request": "?1" };
    expect((await ask("/", { headers })).status).toBe(404);
    expect((await pair({ code: "x" }, headers)).status).toBe(403);
    expect(await opens({ ...headers, origin: `https://${HOST}`, host: HOST })).toBe(false);
  });

  it("opens the WebSocket from the address that serves it, and from no other tailnet page", async () => {
    expect(await opens({ origin: `https://${HOST}`, host: HOST })).toBe(true);
    expect(await opens({ origin: `https://${HOST}:8443`, host: `${HOST}:8443` })).toBe(true);
    expect(await opens({ origin: "https://other.tail1234.ts.net", host: HOST })).toBe(false);
    expect(await opens({ origin: `https://${HOST}:8443`, host: HOST })).toBe(false);
    expect(await opens({ origin: `http://${HOST}`, host: HOST })).toBe(false);
    // A name that resolves to this computer (DNS rebinding) is not one of the tailnet.
    expect(await opens({ origin: "https://evil.example", host: "evil.example" })).toBe(false);
  });

  it("is told the address and a code by a signed-in client, and trades the code for the token once", async () => {
    const client = await daemon.connect();
    const offer = await client.call("pairing.start", {});
    client.ws.close();
    expect(offer).toMatchObject({ url: `https://${HOST}`, problem: null, port: daemon.port });
    expect(offer.expiresAt).toBeGreaterThan(Date.now());

    expect((await pair({ code: offer.code }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await ask("/pair", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ code: offer.code }) })).status).toBe(415);
    expect((await ask("/pair")).status).toBe(405);
    expect((await pair({ code: "22222222" })).status).toBe(403);
    expect((await pair(null)).status).toBe(403);

    const paired = await pair({ code: offer.code }, { origin: `https://${HOST}`, host: HOST });
    expect(paired.status).toBe(200);
    expect(paired.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(paired.body)).toEqual({ token: TOKEN });
    expect((await pair({ code: offer.code })).status).toBe(403);
  });
});

describe("a client that goes quiet", () => {
  let daemon: TestDaemon;
  beforeEach(async () => {
    // Longer than what holds the loop on a slow machine: an answer read late would pass for a missing one.
    daemon = await startDaemon({ heartbeatMs: 250 });
  });
  afterEach(() => daemon.stop());

  it("is let go when it sleeps, so that what it misses does not pile up", async () => {
    const asleep = await daemon.connect();
    const awake = await daemon.connect();
    asleep.ws.pause();
    await until("it is let go", () => (asleep.ws.send("{}"), asleep.ws.readyState !== WebSocket.OPEN), 4000);
    expect(awake.ws.readyState).toBe(WebSocket.OPEN);
  });

  it("gets the time a slow network takes for a heavy answer", async () => {
    const client = await daemon.connect();
    await client.call("threads.subscribe", { threadId: "t" });
    // The next ping waits behind the answer.
    await once(client.ws, "ping");
    client.ws.pause();
    daemon.bus.publish({ type: "terminal.data", threadId: "t", terminalId: "1", data: "x".repeat(20_000_000) });
    await new Promise((r) => setTimeout(r, 900));
    client.ws.resume();
    await until("it has it all", () => client.events.length, 4000);
    await once(client.ws, "ping");
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  });
});
