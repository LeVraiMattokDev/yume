// The shell of the served app. The build fills in its version and files (see vite.config.ts).
const CACHE = "yume-shell-__VERSION__";
const SHELL = __SHELL__;
/** Painted pictures and fonts are kept as they are first used. */
const KEPT = /^\/(assets|icons|skies|bakus)\//;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  const old = (name) => name.startsWith("yume-shell-") && name !== CACHE;
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter(old).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function keep(request, response) {
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

/** The page from the daemon, so that an update shows at once; the kept one while it cannot be reached. A computer that sleeps never says so. */
const page = () =>
  fetch("/", { cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then((response) => keep("/", response))
    .catch(() => caches.match("/"));

const kept = (request) => caches.match(request).then((found) => found ?? fetch(request).then((response) => keep(request, response)));

// Everything else (pairing, health, the frames of agents) goes to the daemon untouched.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") event.respondWith(page());
  else if (KEPT.test(url.pathname)) event.respondWith(kept(request));
});
