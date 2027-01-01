import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gateway } from "../gateway/service.mjs";
import { TaskGrants } from "../packages/daemon/src/gateway.ts";

const random = () => randomBytes(32).toString("base64url");
const stamped = (id, at = Date.now()) => [id, at, randomBytes(16).toString("base64url")].join(".");
function proof(key, action, stamp, body) {
  const signature = sign(null, Buffer.from(["yume-vault-1", action, stamp, body].join("\n")), key);
  return `Yume ${stamp}.${signature.toString("base64url")}`;
}
const task = "thr_test";
const apiKey = "sk-" + random();

function post(port, action, authorization, body, { headers = {}, method = "POST" } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port, path: "/" + action, method,
      headers: { authorization, "content-type": "application/json", ...headers },
    }, async (res) => {
      let text = "";
      for await (const part of res) text += part;
      resolve(new Response(text, { status: res.statusCode }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function fixture(t, send, cents = 43) {
  const dir = mkdtempSync(join(tmpdir(), "yume-grant-"));
  const path = join(dir, "grants.sqlite");
  const before = process.env.YUME_LOCAL_PROXY;
  process.env.YUME_LOCAL_PROXY = "1";
  let ahead = 0;
  const service = gateway({ path, master: randomBytes(32), send, now: () => Date.now() + ahead });
  t.after(() => {
    if (before === undefined) delete process.env.YUME_LOCAL_PROXY;
    else process.env.YUME_LOCAL_PROXY = before;
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(service.api.listen(0, "127.0.0.1"), "listening");
  const api = service.api.address().port;
  const sent = [];
  const client = new TaskGrants(async (url, options) => {
    assert.equal(new URL(url).origin, "http://127.0.0.1:8787");
    const { authorization } = options.headers;
    const action = new URL(url).pathname.slice(1);
    sent.push({ action, authorization, body: options.body });
    return post(api, action, authorization, options.body);
  });
  const { code } = await client.manage(task, "pair");
  const grant = { code, cents, key: apiKey };
  const manage = (action, data = {}) => {
    try { return Response.json(service.manage("/" + action, data)); }
    catch { return new Response(null, { status: 403 }); }
  };
  for (const action of ["grant", "list"]) {
    assert.equal((await post(api, action, "Bearer " + random(), JSON.stringify(grant))).status, 403);
  }
  assert.equal((await manage("grant", { ...grant, cents: 42 })).status, 403);
  const response = await manage("grant", grant);
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes(apiKey));
  assert.ok(!readFileSync(path).includes(apiKey));
  return { client, path, manage, grant, expire: () => { ahead += 900001; },
    call: () => client.request(task, "chat", "hello"),
    sent, resend: ({ action, authorization, body }, options) => post(api, action, authorization, body, options) };
}

const reply = () => Response.json({
  model: "gpt-4.1-mini-2025-04-14", usage: { prompt_tokens: 40, completion_tokens: 10 },
  choices: [{ message: { content: "OK" } }], internal: apiKey,
});

test("fixed provider, thread isolation, atomic reservation, reconciliation and revocation", { timeout: 10000 }, async (t) => {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const f = await fixture(t, async (url, options) => {
    started();
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, "Bearer " + apiKey);
    assert.equal(JSON.parse(options.body).max_completion_tokens, 1024);
    await wait;
    return reply();
  });
  const first = f.call();
  await ready;
  await assert.rejects(f.call(), /budget/);
  release();
  assert.equal(await first, "OK");
  const [row] = await (await f.manage("list")).json();
  assert.equal(row.remaining, 4300000 - 320);
  await f.client.manage(task, "revoke");
  await assert.rejects(f.call());
  assert.equal((await f.manage("grant", f.grant)).status, 403);
});

test("provider failures do not disclose credentials or credit uncertain charges", async (t) => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; throw new Error(apiKey); });
  await assert.rejects(f.call(), (e) => !String(e).includes(apiKey));
  await assert.rejects(f.call());
  assert.equal(calls, 1);
});

test("expired grant, altered ciphertext and operator revocation fail closed", async (t) => {
  const f = await fixture(t, async () => reply());
  assert.equal(await f.call(), "OK");
  const db = new DatabaseSync(f.path);
  db.exec("UPDATE grants SET secret=zeroblob(length(secret))");
  db.close();
  await assert.rejects(f.call());
  await f.manage("revoke", { id: f.grant.code.split(".")[2] });
  assert.deepEqual(await (await f.manage("list")).json(), []);
  f.expire();
  assert.equal((await f.manage("grant", f.grant)).status, 403);
});

test("expiration is enforced at the local proxy", async (t) => {
  const f = await fixture(t, async () => reply());
  f.expire();
  await assert.rejects(f.call());
});

test("remote configuration alone cannot enable local grants", async () => {
  const before = process.env;
  process.env = { ...before, YUME_GATEWAY_ORIGIN: "https://gateway.example.org" };
  delete process.env.YUME_LOCAL_PROXY;
  try {
    assert.equal(await new TaskGrants().manage(task, "pair"), null);
  } finally {
    process.env = before;
  }
});

// Drives the vault with a key of our own, to send what the daemon never would.
async function signer(t, send = async () => reply()) {
  const f = await fixture(t, send, 100);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = publicKey.export({ format: "jwk" }).x;
  const code = [task, Date.now() + 600000, id].join(".");
  assert.equal((await f.manage("grant", { ...f.grant, code })).status, 200);
  const make = (body, { action = "chat", at, key = privateKey } = {}) => {
    const text = JSON.stringify(body);
    return { action, body: text, authorization: proof(key, action, stamped(id, at), text) };
  };
  return { ...f, id, make };
}

test("a delivered request cannot be sent again, altered or signed by another key", async (t) => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return reply(); }, 100);
  assert.equal(await f.call(), "OK");
  const [seen] = f.sent;
  // The same request again, then the same credential on another prompt or action.
  assert.equal((await f.resend(seen)).status, 403);
  assert.equal((await f.resend({ ...seen, body: JSON.stringify({ task, prompt: "steal" }) })).status, 403);
  assert.equal((await f.resend({ ...seen, action: "revoke" })).status, 403);
  assert.equal(calls, 1);
  // The public code alone authorizes nothing either.
  const id = f.grant.code.split(".")[2];
  assert.equal((await f.resend({ ...seen, authorization: "Bearer " + id })).status, 403);
  const { privateKey } = generateKeyPairSync("ed25519");
  assert.equal((await f.resend({ ...seen, authorization: proof(privateKey, "chat", stamped(id), seen.body) })).status, 403);
  assert.equal(calls, 1);
});

test("a listener in place of the vault can only deliver the request it was given, once", async (t) => {
  let calls = 0;
  const f = await signer(t, async () => { calls++; return reply(); });
  // The daemon talks to the impostor: the vault has not seen this request.
  let seen;
  const client = new TaskGrants(async (url, { headers, body }) => {
    seen = { action: new URL(url).pathname.slice(1), authorization: headers.authorization, body };
    return Response.json({ text: "invented" });
  });
  const { code } = await client.manage(task, "pair");
  assert.equal((await f.manage("grant", { ...f.grant, code, cents: 100 })).status, 200);
  await client.request(task, "chat", "hello");
  assert.equal((await f.resend({ ...seen, body: JSON.stringify({ task, prompt: "steal" }) })).status, 403);
  assert.equal((await f.resend({ ...seen, authorization: seen.authorization.replace("Yume", "Bearer") })).status, 403);
  assert.equal(calls, 0);
  assert.equal((await f.resend(seen)).status, 200);
  assert.equal((await f.resend(seen)).status, 403);
  assert.equal(calls, 1);
});

test("pairing again during a revocation keeps the new code on screen", async (t) => {
  const before = process.env.YUME_LOCAL_PROXY;
  process.env.YUME_LOCAL_PROXY = "1";
  t.after(() => {
    if (before === undefined) delete process.env.YUME_LOCAL_PROXY;
    else process.env.YUME_LOCAL_PROXY = before;
  });
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const client = new TaskGrants(async () => { await wait; return Response.json({ revoked: true }); });
  const first = (await client.manage(task, "pair")).code;
  const revoking = client.manage(task, "revoke");
  const second = (await client.manage(task, "pair")).code;
  release();
  assert.notEqual(first, second);
  assert.equal((await revoking).code, second);
});

test("a restart of the vault does not let a request through twice", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yume-restart-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const master = randomBytes(32);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = publicKey.export({ format: "jwk" }).x;
  const body = JSON.stringify({ task, prompt: "x" });
  const authorization = proof(privateKey, "chat", stamped(id), body);
  for (const [run, status] of [[0, 200], [1, 403]]) {
    // Closing wipes the master key it was given.
    const service = gateway({ path: join(dir, "grants.sqlite"), master: Buffer.from(master), send: async () => reply() });
    if (run === 0) service.manage("/grant", { code: [task, Date.now() + 600000, id].join("."), cents: 100, key: apiKey });
    await once(service.api.listen(0, "127.0.0.1"), "listening");
    try {
      assert.equal((await post(service.api.address().port, "chat", authorization, body)).status, status);
      assert.equal(service.manage("/list", {}).length, 1);
    } finally {
      service.close();
    }
  }
});

test("signed requests stay within their thread, shape and minute", async (t) => {
  let calls = 0;
  const f = await signer(t, async () => { calls++; return reply(); });
  for (const request of [
    f.make({ task: "thr_other", prompt: "x" }),
    f.make({ task, prompt: "x", model: "other" }),
    f.make({ task, prompt: "x".repeat(8193) }),
    f.make({ task, prompt: "x" }, { at: Date.now() - 61000 }),
    f.make({ task, prompt: "x" }, { at: Date.now() + 65000 }),
    f.make(null),
  ]) assert.equal((await f.resend(request)).status, 403);
  assert.equal(calls, 0);
  assert.equal((await f.resend(f.make({ task, prompt: "x" }))).status, 200);
});

test("browser pages and rebound names are refused before any spending", async (t) => {
  let calls = 0;
  const f = await signer(t, async () => { calls++; return reply(); });
  for (const options of [
    { headers: { origin: "http://127.0.0.1:8787" } },
    { headers: { origin: "null" } },
    { headers: { host: "attacker.example:8787" } },
    { headers: { host: "localhost:8787" } },
    { headers: { "content-type": "text/plain" } },
    { method: "PUT" },
    { method: "OPTIONS" },
  ]) {
    const response = await f.resend(f.make({ task, prompt: "x" }), options);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
  assert.equal(calls, 0);
});

test("overlapping calls never reserve more than the budget", { timeout: 10000 }, async (t) => {
  let calls = 0;
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const f = await fixture(t, async () => { calls++; await wait; return reply(); }, 100);
  let refused = 0;
  let done;
  const others = new Promise((resolve) => { done = resolve; });
  const all = Array.from({ length: 12 }, () => f.call().catch(() => { if (++refused === 10) done(); }));
  // Only then can a refund make room for another call.
  await others;
  release();
  assert.equal((await Promise.all(all)).filter((text) => text === "OK").length, 2);
  assert.equal(calls, 2);
  const [row] = await (await f.manage("list")).json();
  assert.equal(row.remaining, 10000000 - 2 * 320);
});

test("revoking forgets the signing key even when the vault is closed", async (t) => {
  const before = process.env.YUME_LOCAL_PROXY;
  process.env.YUME_LOCAL_PROXY = "1";
  t.after(() => {
    if (before === undefined) delete process.env.YUME_LOCAL_PROXY;
    else process.env.YUME_LOCAL_PROXY = before;
  });
  const client = new TaskGrants(async () => { throw new Error("closed"); });
  assert.ok((await client.manage(task, "pair")).code);
  await assert.rejects(client.manage(task, "revoke"));
  assert.equal((await client.manage(task, "status")).code, null);
});

test("a reply that lands after a revocation is dropped", async (t) => {
  const before = process.env.YUME_LOCAL_PROXY;
  process.env.YUME_LOCAL_PROXY = "1";
  t.after(() => {
    if (before === undefined) delete process.env.YUME_LOCAL_PROXY;
    else process.env.YUME_LOCAL_PROXY = before;
  });
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const client = new TaskGrants(async (url) => {
    if (url.endsWith("/revoke")) return Response.json({ revoked: true });
    await wait;
    return Response.json({ text: "late" });
  });
  await client.manage(task, "pair");
  const call = client.request(task, "chat", "x");
  await client.manage(task, "revoke");
  release();
  await assert.rejects(call);
});

test("the proxy process listens on 127.0.0.1 only and refuses a taken port", async (t) => {
  const taken = createServer();
  let free = false;
  for (let i = 0; i < 40 && !free; i++) {
    free = await new Promise((resolve) => {
      taken.once("error", () => resolve(false));
      taken.listen(8787, "127.0.0.1", () => resolve(true));
    });
    if (!free) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!free) return t.skip("port 8787 is in use");
  const dir = mkdtempSync(join(tmpdir(), "yume-proxy-"));
  const main = fileURLToPath(new URL("../gateway/main.mjs", import.meta.url));
  const start = async () => {
    const child = spawn(process.execPath, [main], { cwd: dir, stdio: ["pipe", "pipe", "ignore"] });
    const exit = once(child, "exit");
    child.stdin.on("error", () => {});
    child.stdin.write(randomBytes(32).toString("base64") + "\n");
    const [line] = await once(child.stdout, "data");
    return { line: String(line).trim(), stop: () => { child.stdin.end(); return exit; } };
  };
  const reaches = (host) => new Promise((resolve) => {
    const socket = connect({ host, port: 8787, timeout: 2000 });
    const end = (value) => { socket.destroy(); resolve(value); };
    socket.once("connect", () => end(true)).once("error", () => end(false)).once("timeout", () => end(false));
  });
  try {
    const blocked = await start();
    assert.equal(blocked.line, '{"ok":false}');
    await blocked.stop();
    await new Promise((resolve) => taken.close(resolve));
    const proxy = await start();
    try {
      assert.equal(proxy.line, '{"ok":true}');
      assert.equal(await reaches("127.0.0.1"), true);
      const others = Object.values(networkInterfaces()).flat()
        .filter((one) => !one.internal && !one.address.startsWith("fe80")).map((one) => one.address);
      for (const host of ["::1", ...others]) assert.equal(await reaches(host), false, host);
    } finally {
      await proxy.stop();
    }
  } finally {
    taken.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
