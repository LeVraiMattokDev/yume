import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gateway } from "../gateway/service.mjs";
import { TaskGrants } from "../packages/daemon/src/gateway.ts";

const random = () => randomBytes(32).toString("base64url");
const task = "thr_test";
const apiKey = "sk-" + random();


function post(port, action, token, body) {
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port, path: "/" + action, method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    }, async (res) => {
      let text = "";
      for await (const part of res) text += part;
      resolve(new Response(text, { status: res.statusCode }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

async function fixture(t, send) {
  const dir = mkdtempSync(join(tmpdir(), "yume-grant-"));
  const path = join(dir, "grants.sqlite");
  const before = process.env.YUME_LOCAL_PROXY;
  process.env.YUME_LOCAL_PROXY = "1";
  let time = Date.now();
  const service = gateway({ path, master: randomBytes(32), send, now: () => time });
  t.after(() => {
    if (before === undefined) delete process.env.YUME_LOCAL_PROXY;
    else process.env.YUME_LOCAL_PROXY = before;
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(service.api.listen(0, "127.0.0.1"), "listening");
  const api = service.api.address().port;
  let bearer;
  const client = new TaskGrants(async (url, options) => {
    assert.equal(new URL(url).origin, "http://127.0.0.1:8787");
    bearer = options.headers.authorization.slice(7);
    return post(api, new URL(url).pathname.slice(1), bearer, JSON.parse(options.body));
  });
  const { code } = await client.manage(task, "pair");
  time = Date.now();
  const grant = { code, cents: 43, key: apiKey };
  const manage = (action, data = {}) => {
    try { return Response.json(service.manage("/" + action, data)); }
    catch { return new Response(null, { status: 403 }); }
  };
  for (const action of ["grant", "list"]) {
    assert.equal((await post(api, action, random(), grant)).status, 403);
  }
  assert.equal((await manage("grant", { ...grant, cents: 42 })).status, 403);
  const response = await manage("grant", grant);
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes(apiKey));
  assert.ok(!readFileSync(path).includes(apiKey));
  return { client, path, manage, grant, expire: () => { time += 900001; },
    call: () => client.request(task, "chat", "hello"),
    replay: (body) => post(api, "chat", bearer, body) };
}

const reply = () => Response.json({
  model: "gpt-4.1-mini-2025-04-14", usage: { prompt_tokens: 40, completion_tokens: 10 },
  choices: [{ message: { content: "OK" } }], internal: apiKey,
});

test("fixed provider, thread isolation, atomic reservation, reconciliation and revocation", async (t) => {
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
  assert.equal((await f.replay({ task: "thr_other", prompt: "x" })).status, 403);
  assert.equal((await f.replay({ task, prompt: "x", model: "other" })).status, 403);
  await f.client.manage(task, "revoke");
  assert.equal((await f.replay({ task, prompt: "x" })).status, 403);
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
