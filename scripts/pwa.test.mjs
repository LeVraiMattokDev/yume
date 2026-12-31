import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const origin = "https://yume.test";
const shell = ["/", "/assets/app.js"];
const source = readFileSync(new URL("../apps/desktop/pwa/service-worker.js", import.meta.url), "utf8")
  .replace("__VERSION__", "test").replace("__SHELL__", JSON.stringify(shell));

/** Exercise the installed worker with memory-backed responses and explicit storage failures. */
function worker() {
  const handlers = {};
  const values = new Map([["/", "offline"], ["/assets/app.js", "installed"]]);
  const path = (request) => new URL(request.url || request, origin).pathname;
  const cache = {
    async match(request) {
      const body = values.get(path(request));
      return body && new Response(body);
    },
    async put(request, response) { values.set(path(request), await response.text()); },
  };
  const caches = { open: async () => cache, match: (request) => cache.match(request) };
  const network = { read: async () => new Response("online") };
  runInNewContext(source, {
    self: { location: { origin }, addEventListener: (type, listener) => { handlers[type] = listener; } },
    URL, Response, AbortSignal, AbortController, setTimeout, clearTimeout, caches,
    fetch: (...args) => network.read(...args),
  });
  const request = async (target, method = "GET") => {
    let result;
    const tasks = [];
    handlers.fetch({
      request: { url: new URL(target, origin).href, mode: target === "/" ? "navigate" : "same-origin", method },
      respondWith: (response) => { result = response; },
      waitUntil: (task) => tasks.push(task),
    });
    const response = await result;
    await Promise.all(tasks);
    return response;
  };
  return { request, cache, caches, network, values };
}

test("a complete installed shell stays available through offline and temporary server failures", async () => {
  const { request, network } = worker();
  network.read = async () => { throw new Error("offline"); };
  assert.equal(await (await request("/")).text(), "offline");
  network.read = async () => new Response("unavailable", { status: 503 });
  assert.equal(await (await request("/")).text(), "offline");
  network.read = async () => new Response("denied", { status: 403 });
  assert.equal((await request("/")).status, 403);
});

test("a newer page cannot replace the installed index before its own assets are available", async () => {
  const { request, network } = worker();
  assert.equal(await (await request("/")).text(), "online");
  network.read = async () => { throw new Error("offline"); };
  assert.equal(await (await request("/")).text(), "offline");
  assert.equal(await (await request("/assets/app.js")).text(), "installed");
});

test("a full cache does not turn a successful download into a failed fetch", async () => {
  const { request, cache } = worker();
  cache.put = async () => { throw new DOMException("Full", "QuotaExceededError"); };
  assert.equal(await (await request("/icons/new.png")).text(), "online");
  assert.equal(await (await request("/")).text(), "online");
});

test("network assets still load when the cache cannot be opened or read", async () => {
  const { request, cache, caches } = worker();
  cache.match = async () => { throw new Error("unavailable"); };
  assert.equal(await (await request("/skies/new.jpg")).text(), "online");
  caches.open = () => { throw new Error("disabled"); };
  assert.equal(await (await request("/assets/optional.js")).text(), "online");
});

test("only static resources are kept, with pairing, frames and other origins left alone", async () => {
  const { request, values, network } = worker();
  for (const url of ["/pair", "/health", "/frame/ui/page", "https://elsewhere.test/assets/private.js"]) {
    assert.equal(await request(url), undefined);
  }
  assert.equal(await request("/icons/icon.png", "POST"), undefined);
  assert.equal(await (await request("/icons/icon.png")).text(), "online");
  assert.equal(values.get("/icons/icon.png"), "online");
  network.read = async () => new Response("not found", { status: 404 });
  assert.equal((await request("/icons/gone.png")).status, 404);
  assert.equal(values.has("/icons/gone.png"), false);
});
