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

async function cached(request) {
  try {
    return await caches.match(request, { cacheName: CACHE });
  } catch {
    // A browser can withdraw access to storage while the app is running.
    return undefined;
  }
}

/** Show an update immediately, but keep the installed index with its own scripts
 * until the next worker has installed the entire new version. */
async function page() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  let response;
  try {
    response = await fetch("/", { cache: "no-store", signal: controller.signal });
  } catch {
    return (await cached("/")) ?? Response.error();
  } finally {
    clearTimeout(timeout);
  }
  return response.status >= 500 ? (await cached("/")) ?? response : response;
}

async function remember(request, response) {
  try {
    await (await caches.open(CACHE)).put(request, response);
  } catch {
    // The device may be full or have disabled storage after installation.
  }
}

async function kept(event) {
  const { request } = event;
  const found = await cached(request);
  if (found) return found;
  const response = await fetch(request);
  if (response.ok) event.waitUntil(remember(request, response.clone()));
  return response;
}

// Everything else (pairing, health, the frames of agents) goes to the daemon untouched.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") event.respondWith(page());
  else if (KEPT.test(url.pathname)) event.respondWith(kept(event));
});
