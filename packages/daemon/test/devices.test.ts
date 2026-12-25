import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { appPairLink, CloseCodes, newNonce, parsePairLink, PROTOCOL_VERSION, proofOf, remoteOrigin, type PairedDevice, type RpcMethod, type RpcParams, type RpcResults, type ServerFrame } from "@yume/protocol";
import type { PushMessage } from "../src/push.ts";
import { nameExists, readTunnelOutput } from "../src/tunnel.ts";
import { startDaemon, TOKEN, until, type DaemonOptions, type TestDaemon } from "./fixtures/daemon.ts";

const PHONE = { name: "Pixel", platform: "android" };
const EXPO = "ExponentPushToken[abc]";

let daemon: TestDaemon | null = null;
const start = async (options?: DaemonOptions) => (daemon = await startDaemon(options));
/** Phones that signed in: they leave before the database closes. */
const phones: { ws: WebSocket; deviceId: string }[] = [];
afterEach(async () => {
  for (const { ws } of phones) ws.terminate();
  await until("the phones left", () => phones.every((p) => !daemon?.devices.isOnline(p.deviceId)));
  phones.length = 0;
  await daemon?.stop();
  daemon = null;
});

const post = (port: number, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function pairPhone(d: TestDaemon, port = d.port): Promise<PairedDevice> {
  const owner = await d.connect();
  const { code } = await owner.call("pairing.start", {});
  owner.ws.close();
  const res = await post(port, { code, device: PHONE });
  expect(res.status).toBe(200);
  return (await res.json()) as PairedDevice;
}

/** Signs in as the mobile app does. Rejects with the close code. */
function signIn(port: number, { deviceId, token }: { deviceId?: string; token: string }, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  const pending = new Map<number, (f: Extract<ServerFrame, { t: "res" }>) => void>();
  const nonce = newNonce();
  let seq = 0;
  const call = <M extends RpcMethod>(method: M, params: RpcParams<M>) =>
    new Promise<RpcResults[M]>((resolve, reject) => {
      pending.set(++seq, (f) => (f.ok ? resolve(f.result as RpcResults[M]) : reject(new Error(f.error?.code))));
      ws.send(JSON.stringify({ t: "req", id: seq, method, params }));
    });
  return new Promise<{ ws: WebSocket; call: typeof call; closed: Promise<number> }>((resolve, reject) => {
    const closed = new Promise<number>((done) => ws.on("close", done));
    void closed.then(reject);
    ws.on("error", () => reject(new Error("refused")));
    ws.on("open", () => ws.send(JSON.stringify({ t: "challenge", nonce, device: deviceId })));
    ws.on("message", async (raw) => {
      const f = JSON.parse(String(raw)) as ServerFrame;
      if (f.t === "proof") {
        if (f.proof !== (await proofOf(token, `daemon:${nonce}`))) return ws.close();
        ws.send(JSON.stringify({ t: "auth", proof: await proofOf(token, `client:${nonce}:${f.nonce}`), client: "test", protocol: PROTOCOL_VERSION }));
      } else if (f.t === "hello") {
        if (deviceId) phones.push({ ws, deviceId });
        resolve({ ws, call, closed });
      }
      else if (f.t === "res") pending.get(f.id)?.(f);
    });
  });
}

describe("pairing links", () => {
  it("carry the address and the code, whichever app they are for", () => {
    const read = { url: "https://my-pc.tail1234.ts.net", code: "ABCD2345" };
    expect(parsePairLink("https://my-pc.tail1234.ts.net/#pair=ABCD2345")).toEqual(read);
    expect(parsePairLink(appPairLink(read.url, read.code))).toEqual(read);
    expect(parsePairLink(appPairLink("https://a.ts.net:8443", "ABCD-2345"))).toEqual({ url: "https://a.ts.net:8443", code: "ABCD-2345" });
  });

  it("are refused without HTTPS, without a code, or with more than an address", () => {
    for (const bad of ["", "hello", "https://a.ts.net/", "http://a.ts.net/#pair=ABCD2345", "https://user@evil.example/#pair=ABCD2345", "https://a.ts.net/path#pair=ABCD2345", "yume://pair?url=javascript%3Aalert(1)#pair=ABCD2345", "yume://pair?url=%#pair=ABCD2345"]) {
      expect(parsePairLink(bad), bad).toBeNull();
    }
    expect(parsePairLink("http://10.0.2.2:7420/#pair=ABCD2345", true)?.url).toBe("http://10.0.2.2:7420");
  });

  it("take an address as it is typed", () => {
    expect(remoteOrigin(" My-PC.tail1234.ts.net/ ")).toBe("https://my-pc.tail1234.ts.net");
    expect(remoteOrigin("https://yume.example.com:8443")).toBe("https://yume.example.com:8443");
    expect(remoteOrigin("not an address")).toBeNull();
  });
});

describe("a paired device", () => {
  it("gets a key of its own, never the token, and signs in with it", async () => {
    const d = await start();
    const first = await pairPhone(d);
    const second = await pairPhone(d);
    expect(first.token).not.toBe(TOKEN);
    expect(first.token).not.toBe(second.token);
    expect(first.computerId).toBe(second.computerId);
    // Phones keep it: a pairing made by an older version is still the same computer.
    expect(first.computerId).toBe((await proofOf(TOKEN, "computer")).slice(0, 32));
    expect(JSON.stringify(first)).not.toContain(TOKEN);

    const phone = await signIn(d.port, first);
    const list = await phone.call("devices.list", {});
    expect(list).toMatchObject([{ id: first.deviceId, ...PHONE, online: true, push: false }, { id: second.deviceId, online: false }]);
    expect(JSON.stringify(list)).not.toContain(first.token);
    phone.ws.close();
    await until("the phone left", () => !d.devices.isOnline(first.deviceId));
  });

  it("cannot use another key, another name, nor its key as the token", async () => {
    const d = await start();
    const a = await pairPhone(d);
    const b = await pairPhone(d);
    await expect(signIn(d.port, { deviceId: "dev_unknown", token: a.token })).rejects.toBe(CloseCodes.unauthorized);
    await expect(signIn(d.port, { deviceId: a.deviceId, token: b.token })).rejects.toBeDefined();
    await expect(signIn(d.port, { token: a.token })).rejects.toBeDefined();
    expect((await fetch(`http://127.0.0.1:${d.port}/mcp`, { method: "POST", headers: { authorization: `Bearer ${a.token}` } })).status).toBe(401);
  });

  it("is shut out at once when it is removed", async () => {
    const d = await start();
    const paired = await pairPhone(d);
    const phone = await signIn(d.port, paired);
    const owner = await d.connect();
    await owner.call("devices.remove", { deviceId: paired.deviceId });
    owner.ws.close();
    expect(await phone.closed).toBe(CloseCodes.unauthorized);
    await expect(signIn(d.port, paired)).rejects.toBe(CloseCodes.unauthorized);
  });

  it("is taken for gone once it no longer answers, so that its notifications leave", async () => {
    const d = await start({ heartbeatMs: 50 });
    const [quiet, there] = [await pairPhone(d), await pairPhone(d)];
    const phone = await signIn(d.port, quiet);
    const other = await signIn(d.port, there);
    // What `ws` does by itself, and a phone without a network cannot.
    phone.ws.pong = () => {};
    await phone.closed;
    await until("it is offline", () => !d.devices.isOnline(quiet.deviceId));
    expect(d.devices.isOnline(there.deviceId)).toBe(true);
    other.ws.close();
  });

  it("is gone once it left, even while it signed in or after it did so twice", async () => {
    const d = await start();
    const paired = await pairPhone(d);
    for (const [times, leave] of [[1, "terminate"], [2, "close"]] as const) {
      const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws`);
      const nonce = newNonce();
      ws.on("open", () => ws.send(JSON.stringify({ t: "challenge", nonce, device: paired.deviceId })));
      ws.on("message", async (raw) => {
        const f = JSON.parse(String(raw)) as ServerFrame;
        if (f.t !== "proof") return;
        const auth = JSON.stringify({ t: "auth", proof: await proofOf(paired.token, `client:${nonce}:${f.nonce}`), client: "test", protocol: PROTOCOL_VERSION });
        for (let i = 0; i < times; i++) ws.send(auth);
        ws[leave]();
      });
      await new Promise((done) => ws.on("close", done));
      await new Promise((r) => setTimeout(r, 50));
      expect(d.devices.isOnline(paired.deviceId)).toBe(false);
    }
  });

  it("comes and goes while the disk is full", async () => {
    const d = await start();
    const paired = await pairPhone(d);
    d.sqlite.pragma("query_only = 1");
    const phone = await signIn(d.port, paired);
    phone.ws.close();
    await until("the phone left", () => !d.devices.isOnline(paired.deviceId));
  });

  it("gives access to nobody else, and removes only itself", async () => {
    const d = await start();
    const mine = await pairPhone(d);
    const other = await pairPhone(d);
    const phone = await signIn(d.port, mine);
    await expect(phone.call("pairing.start", {})).rejects.toThrow("unauthorized");
    await expect(phone.call("tunnel.start", {})).rejects.toThrow("unauthorized");
    await expect(phone.call("tunnel.stop", {})).rejects.toThrow("unauthorized");
    await expect(phone.call("devices.remove", { deviceId: other.deviceId })).rejects.toThrow("unauthorized");
    await phone.call("devices.remove", { deviceId: mine.deviceId });
    expect(await phone.closed).toBe(CloseCodes.unauthorized);
    expect(d.devices.list().map((x) => x.id)).toEqual([other.deviceId]);
  });

  it("is not paired without a name, and the code stays good", async () => {
    const d = await start();
    const owner = await d.connect();
    const { code } = await owner.call("pairing.start", {});
    owner.ws.close();
    for (const device of [null, {}, { name: " ", platform: "ios" }, { name: "x", platform: "windows" }]) expect((await post(d.port, { code, device })).status).toBe(400);
    expect((await post(d.port, { code, device: PHONE })).status).toBe(200);
  });
});

/** Stands in for cloudflared: prints what it prints, then stays there. */
const fakeTunnel = (lines: string[], stay = true): DaemonOptions["tunnelOptions"] & { args: string[][] } => {
  const args: string[][] = [];
  return {
    args,
    installed: () => true,
    spawn: (given) => {
      args.push(given);
      return spawn(process.execPath, ["-e", `console.error(${JSON.stringify(lines.join("\n"))}); ${stay ? "setInterval(() => {}, 1000)" : "process.exit(1)"}`], { stdio: ["ignore", "ignore", "pipe"] });
    },
  };
};
const UP = ["INF |  https://quiet-moon.trycloudflare.com  |", "INF Registered tunnel connection connIndex=0"];

describe("the public tunnel", () => {
  it("reads the address once it leads somewhere", () => {
    expect(readTunnelOutput(UP[0]!)).toBeNull();
    expect(readTunnelOutput(UP.join("\n"))).toBe("https://quiet-moon.trycloudflare.com");
    expect(readTunnelOutput(`failed to request https://api.trycloudflare.com/tunnel\n${UP[1]}`)).toBeNull();
  });

  it("lets a paired phone in, and nothing else", async () => {
    const tunnelOptions = fakeTunnel(UP);
    const d = await start({ tunnelOptions, webDir: null });
    const owner = await d.connect();
    expect((await owner.call("tunnel.start", {})).state).toBe("starting");
    await until("the tunnel is open", () => d.tunnel.get().state !== "starting");
    expect(d.tunnel.get()).toEqual({ state: "on", url: "https://quiet-moon.trycloudflare.com", problem: null });
    expect(await owner.call("remote.addresses", {})).toContainEqual({ kind: "tunnel", url: "https://quiet-moon.trycloudflare.com" });
    const target = new URL(tunnelOptions.args[0]!.at(-1)!);
    const gateway = Number(target.port);
    expect(gateway).not.toBe(d.port);

    for (const path of ["/", "/health", "/health?nonce=1", "/mcp", "/frame/artifact/page"]) {
      expect((await fetch(new URL(path, target), { headers: { authorization: `Bearer ${TOKEN}` } })).status, path).toBe(404);
    }

    // The token opens nothing here, sent or signed with, nor does a code without a device.
    const { code } = await owner.call("pairing.start", {});
    expect((await post(gateway, { code })).status).toBe(400);
    expect((await post(gateway, { code, device: PHONE }, { origin: "https://quiet-moon.trycloudflare.com" })).status).toBe(404);
    await expect(signIn(gateway, { token: TOKEN })).rejects.toBe(CloseCodes.unauthorized);
    await expect(signIn(gateway, { token: TOKEN }, { authorization: `Bearer ${TOKEN}` })).rejects.toBe(CloseCodes.unauthorized);
    const direct = new WebSocket(`ws://127.0.0.1:${gateway}/ws`);
    direct.on("open", () => direct.send(JSON.stringify({ t: "auth", token: TOKEN, client: "x", protocol: PROTOCOL_VERSION })));
    expect(await new Promise((done) => direct.on("close", done))).toBe(CloseCodes.unauthorized);

    const paired = (await (await post(gateway, { code, device: PHONE })).json()) as PairedDevice;
    await expect(signIn(gateway, paired, { origin: "https://evil.example" })).rejects.toBeDefined();
    const phone = await signIn(gateway, paired, { origin: `http://127.0.0.1:${gateway}` });
    expect(await phone.call("threads.list", {})).toEqual([]);

    // Closed, with everyone who came through it.
    expect((await owner.call("tunnel.stop", {})).state).toBe("off");
    await phone.closed;
    await expect(fetch(target)).rejects.toThrow();
    expect(await owner.call("remote.addresses", {})).toEqual([]);
    owner.ws.close();
  });

  it("holds few connections that do not sign in", async () => {
    const tunnelOptions = fakeTunnel(UP);
    const d = await start({ tunnelOptions });
    await d.tunnel.start();
    const port = Number(new URL(tunnelOptions.args[0]!.at(-1)!).port);
    const open = () =>
      new Promise<number>((resolve) => {
        const req = request({ host: "127.0.0.1", port, path: "/ws", headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } });
        req.on("upgrade", () => resolve(101));
        req.on("response", (res) => resolve(res.statusCode!));
        req.end();
      });
    for (let i = 0; i < 16; i++) expect(await open()).toBe(101);
    expect(await open()).toBe(403);
  });

  it("gives its address only once the name exists", async () => {
    let answers = 0;
    const missing = Object.assign(new Error(), { code: "ENOTFOUND" });
    const lookup = async () => {
      if (++answers < 3) throw missing;
    };
    await nameExists("a.example", () => true, { lookup, everyMs: 1 });
    expect(answers).toBe(3);
    // Resolvers out of reach: no reason to wait. Tunnel closed: nobody waits.
    const blocked = async () => {
      answers++;
      throw Object.assign(new Error(), { code: "ETIMEOUT" });
    };
    await nameExists("a.example", () => true, { lookup: blocked, everyMs: 1 });
    await nameExists("a.example", () => false, { lookup: blocked, everyMs: 1 });
    expect(answers).toBe(4);

    let ready = () => {};
    const d = await start({ tunnelOptions: { ...fakeTunnel(UP), nameExists: () => new Promise((r) => (ready = r)) } });
    const opened = d.tunnel.start();
    await new Promise((r) => setTimeout(r, 1000));
    expect(d.tunnel.get()).toEqual({ state: "starting", url: null, problem: null });
    d.tunnel.stop();
    ready();
    expect((await opened).state).toBe("off");
    expect(d.tunnel.get().state).toBe("off");
  });

  it("opens again right after it was stopped while it opened", async () => {
    const tunnelOptions = fakeTunnel(UP);
    const d = await start({ tunnelOptions });
    void d.tunnel.start();
    await until("cloudflared runs", () => tunnelOptions.args.length);
    d.tunnel.stop();
    await new Promise((r) => setImmediate(r));
    expect((await d.tunnel.start()).state).toBe("on");
  });

  it("says why it could not open", async () => {
    const d = await start();
    expect(await d.tunnel.start()).toEqual({ state: "failed", url: null, problem: "missing" });
    await d.stop();
    const refused = await start({ tunnelOptions: fakeTunnel(["ERR failed to request quick Tunnel"], false) });
    expect(await refused.tunnel.start()).toEqual({ state: "failed", url: null, problem: "refused" });
    await refused.stop();
    const unwritable = await start({ tunnelOptions: fakeTunnel(UP) });
    mkdirSync(join(unwritable.dir, "cloudflared.yml"));
    expect(await unwritable.tunnel.start()).toEqual({ state: "failed", url: null, problem: "refused" });
  });
});

describe("push notifications", () => {
  const recorder = (answer: object = {}) => {
    const sent: PushMessage[] = [];
    const pushFetch = (async (_url: unknown, init?: RequestInit) => {
      sent.push(...(JSON.parse(String(init?.body)) as PushMessage[]));
      return Response.json(answer);
    }) as typeof fetch;
    return { sent, pushFetch };
  };
  const ask = (d: TestDaemon, threadId: string, ...ids: string[]) =>
    d.bus.publish({ type: "thread.approvals", threadId, approvals: ids.map((requestId) => ({ threadId, turnId: "t", requestId, toolName: "x", title: "x", createdAt: 1 })) });

  it("reach a phone whose app is closed, with the title of the thread only", async () => {
    const { sent, pushFetch } = recorder();
    const d = await start({ pushFetch });
    const paired = await pairPhone(d);
    const phone = await signIn(d.port, paired);
    await phone.call("devices.push", { token: EXPO, locale: "fr", approvals: true, finished: true });
    const thread = await phone.call("threads.create", { providerId: "mock", title: "Night mode", mode: "full-access" });
    const approvals = [{ threadId: thread.id, turnId: "t", requestId: "r1", toolName: "Bash", title: "Run · rm secret", createdAt: 1 }];

    // Open: the app shows it itself.
    d.bus.publish({ type: "thread.approvals", threadId: thread.id, approvals });
    expect(sent).toEqual([]);

    phone.ws.close();
    await until("the phone left", () => !d.devices.isOnline(paired.deviceId));
    // The same request, listed again: said once.
    d.bus.publish({ type: "thread.approvals", threadId: thread.id, approvals });
    expect(sent).toEqual([]);
    d.bus.publish({ type: "thread.approvals", threadId: thread.id, approvals: [...approvals, { ...approvals[0]!, requestId: "r2" }] });
    d.bus.publish({ type: "turn.completed", threadId: thread.id, turnId: "t", at: 1, interrupted: true });
    d.bus.publish({ type: "turn.completed", threadId: thread.id, turnId: "t", at: 1 });
    await until("both sent", () => sent.length === 2);
    expect(sent[0]).toEqual({ to: EXPO, title: "Night mode", body: "A besoin de votre autorisation", data: { threadId: thread.id, computerId: paired.computerId }, sound: "default", priority: "high", channelId: "approvals" });
    expect(sent[1]?.body).toBe("Terminé");
    expect(JSON.stringify(sent)).not.toContain("secret");
  });

  it("reach a phone that was gone without a word when they came", async () => {
    const { sent, pushFetch } = recorder();
    // Room for a slow machine: an answer read late would pass for a missing one.
    const d = await start({ pushFetch, heartbeatMs: 250 });
    const phone = await signIn(d.port, await pairPhone(d));
    await phone.call("devices.push", { token: EXPO, locale: "en", approvals: true, finished: true });
    const { id } = await phone.call("threads.create", { providerId: "mock", title: "T" });
    ask(d, id, "shown");
    phone.ws.pong();
    // Answered after what came before it.
    await phone.call("daemon.info", {});
    phone.ws.pong = () => {};
    await once(phone.ws, "ping");
    ask(d, id, "shown", "missed");
    await phone.closed;
    await until("it is told", () => sent.length > 0);
    expect(sent).toHaveLength(1);
  });

  it("leave out what the app shows, and what was answered on the computer", async () => {
    const { sent, pushFetch } = recorder();
    const d = await start({ pushFetch });
    const { deviceId } = await pairPhone(d);
    d.devices.setPush(deviceId, { token: EXPO, locale: "en", approvals: true, finished: true });
    const owner = await d.connect();
    const waits = await owner.call("threads.create", { providerId: "mock", title: "Waits" });
    const answered = await owner.call("threads.create", { providerId: "mock", title: "Answered" });
    // It changed networks: the connection it had is dead, the app shows the request with the other one.
    for (let i = 0; i < 2; i++) d.devices.came(deviceId);
    ask(d, waits.id, "shown");
    d.devices.left(deviceId, false);
    d.devices.heard(deviceId);
    ask(d, waits.id, "shown", "missed");
    ask(d, answered.id, "r");
    ask(d, answered.id);
    d.devices.left(deviceId, false);
    await until("it is told", () => sent.length > 0);
    expect(sent.map((m) => m.title)).toEqual(["Waits"]);
    owner.ws.close();
  });

  it("follow what the phone asked for, and stop once the app is gone from it", async () => {
    const { sent, pushFetch } = recorder({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] });
    const d = await start({ pushFetch });
    const paired = await pairPhone(d);
    const phone = await signIn(d.port, paired);
    await phone.call("devices.push", { token: EXPO, locale: "en", approvals: false, finished: true });
    const thread = await phone.call("threads.create", { providerId: "mock", title: "T" });
    phone.ws.close();
    await until("the phone left", () => !d.devices.isOnline(paired.deviceId));
    d.bus.publish({ type: "thread.approvals", threadId: thread.id, approvals: [{ threadId: thread.id, turnId: "t", requestId: "r", toolName: "x", title: "x", createdAt: 1 }] });
    d.bus.publish({ type: "turn.failed", threadId: thread.id, turnId: "t", error: "boom", at: 1 });
    await until("the token was dropped", () => !d.devices.list()[0]?.push);
    expect(sent.map((m) => m.body)).toEqual(["Stopped on an error"]);
  });

  it("belong to the last pairing of a phone", async () => {
    const d = await start();
    const [old, latest] = [await pairPhone(d), await pairPhone(d)];
    d.devices.setPush(old.deviceId, { token: EXPO, locale: "en", approvals: true, finished: true });
    d.devices.setPush(latest.deviceId, { token: EXPO, locale: "en", approvals: true, finished: true });
    expect(d.devices.pushTargets().map((t) => t.id)).toEqual([latest.deviceId]);
  });
});
