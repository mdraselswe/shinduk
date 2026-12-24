/* Service worker. Generated from scripts/sw.template.js by scripts/generate-assets.ts
   (and, in static mode, scripts/service-worker.ts); do not edit public/sw.js or out/sw.js. */
const VERSION = "__VERSION__";
/** Every file of the offline copy: [address, hash of its content]. */
const PRECACHE = __PRECACHE__;
/** Big files few people need, [address, hash]: in the copy only from their first use on. */
const KEPT_ON_USE = __KEPT_ON_USE__;
/**
 * Paths that belong to one signed-in person (site.privatePaths, with and
 * without each locale prefix). They are never cached, so a shared device
 * can't show someone else's account offline or after sign-out.
 */
const PRIVATE = __PRIVATE__;
/**
 * Static builds: private pages are generic app shells (every person's data
 * stays in their browser's IndexedDB, never in the HTML), so they may be
 * served from the cache when offline. Server builds never cache them.
 */
const SHELL_PRIVATE = __SHELL_PRIVATE__;
const CACHE = `site-${VERSION}`;
/** How long a page request may take before the cached copy is shown. */
const NETWORK_TIMEOUT_MS = 3500;
/** How long one file of the offline copy may take, try by try: a request that hangs would hold up the install for ever. */
const FILE_TRIES_MS = [25000, 60000, 180000];

/** The start of a file's SHA-256, as long as the hashes in PRECACHE. */
async function digest(response) {
  const hash = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
  return Array.from(new Uint8Array(hash, 0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Puts one file from the network in the copy; asks again when no answer comes. */
async function download(cache, url) {
  for (const [i, limit] of FILE_TRIES_MS.entries()) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), limit);
    let response;
    try {
      // Only build files have a new name for new content; for the rest, ask past the browser's cache.
      // Again: without that cache, where the request may be waiting for another one to end.
      const how = i > 0 ? "no-store" : url.startsWith("/_next/static/") ? "default" : "no-cache";
      response = await fetch(url, { cache: how, signal: stop.signal });
      if (response.ok) {
        await cache.put(url, response);
        return;
      }
    } catch (error) {
      if (i === FILE_TRIES_MS.length - 1) throw error;
      continue;
    } finally {
      clearTimeout(timer);
    }
    throw new Error(`${url}: ${response.status}`);
  }
}

/**
 * Fills this version's copy. A file an earlier version has with the same
 * content is taken from there, so an update downloads only what changed.
 */
async function fill() {
  const names = (await caches.keys()).filter((k) => k.startsWith("site-"));
  const copies = await Promise.all(names.map((k) => caches.open(k)));
  const cache = await caches.open(CACHE);
  const reuse = async (url, hash) => {
    for (const copy of copies) {
      const hit = await copy.match(url);
      if (!hit || (await digest(hit.clone())) !== hash) continue;
      await cache.put(url, hit);
      return true;
    }
    return false;
  };
  const todo = [...PRECACHE];
  const work = async () => {
    for (let next = todo.pop(); next; next = todo.pop()) {
      const [url, hash] = next;
      if (await reuse(url, hash)) continue;
      await download(cache, url);
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  await Promise.all(KEPT_ON_USE.map(([url, hash]) => reuse(url, hash)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(fill().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("site-") && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// ── Shinduk: share target + video streaming ─────────────────────────────────

const INBOX = "shinduk-share-inbox";
const SHARE_TARGET = "/app/share-target/";
const STREAM_PREFIX = "/__stream/";
const BLOCK = 1024 * 1024;

/** Files shared to the installed app (Android share sheet) wait here until the page picks them up. */
async function receiveShare(request) {
  const form = await request.formData();
  const cache = await caches.open(INBOX);
  let n = 0;
  for (const value of form.getAll("files")) {
    if (typeof value === "string") continue;
    const key = `/__inbox/${Date.now()}-${n++}`;
    await cache.put(
      key,
      new Response(value, {
        headers: {
          "Content-Type": value.type || "application/octet-stream",
          "X-File-Name": encodeURIComponent(value.name || "shared-file"),
          "X-Last-Modified": String(value.lastModified || Date.now()),
        },
      }),
    );
  }
  return Response.redirect(`/app/upload/?shared=${n}`, 303);
}

/** A tab that says nothing for this long is asleep or shows another page: the next one is asked too. */
const TAB_SILENCE_MS = 2000;
const TAB_LIMIT_MS = 60000;

/**
 * Asks an open Shinduk tab for bytes [start, end) of a file (the Telegram
 * connection lives in the page). The tab that plays the video is asked first.
 */
async function askPage(clientId, fileId, start, end) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const waiting = windows.sort((a, b) => Number(b.id === clientId) - Number(a.id === clientId));
  return new Promise((resolve, reject) => {
    let open = 0;
    let timer;
    const limit = setTimeout(() => reject(new Error("timeout")), TAB_LIMIT_MS);
    const askNext = () => {
      clearTimeout(timer);
      const client = waiting.shift();
      if (!client) {
        if (open === 0) {
          clearTimeout(limit);
          reject(new Error("no-tab"));
        }
        return;
      }
      open += 1;
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => {
        if (e.data?.working) return clearTimeout(timer);
        channel.port1.close();
        open -= 1;
        if (!e.data?.ok) return askNext();
        clearTimeout(timer);
        clearTimeout(limit);
        resolve(e.data.bytes);
      };
      client.postMessage({ type: "shk-range", fileId, start, end }, [channel.port2]);
      timer = setTimeout(askNext, TAB_SILENCE_MS);
    };
    askNext();
  });
}

/** /__stream/<fileId>?size=<bytes>&type=<mime>: answers Range requests so <video> can seek. */
async function stream(request, url, clientId) {
  const fileId = decodeURIComponent(url.pathname.slice(STREAM_PREFIX.length).replace(/\/$/, ""));
  const size = Number(url.searchParams.get("size") || "0");
  const type = url.searchParams.get("type") || "application/octet-stream";
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get("Range") || "");
  const start = range && range[1] ? Number(range[1]) : 0;
  // One aligned block per response keeps memory flat; the player asks for the rest.
  const blockEnd = Math.min(size, (Math.floor(start / BLOCK) + 1) * BLOCK);
  const wanted = range && range[2] ? Math.min(Number(range[2]) + 1, blockEnd) : blockEnd;
  if (start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  try {
    const bytes = await askPage(clientId, fileId, start, wanted);
    return new Response(bytes, {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Length": String(bytes.byteLength),
        "Content-Range": `bytes ${start}-${start + bytes.byteLength - 1}/${size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Stream unavailable", { status: 503 });
  }
}

/** The page calls clearOfflineCache() (src/features/pwa) on sign-out. */
self.addEventListener("message", (event) => {
  if (event.data?.type === "clear-cache") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys.filter((k) => /^(site|opened)-/.test(k) || k === INBOX).map((k) => caches.delete(k)),
          ),
        ),
    );
  }
});

const isPrivate = (url) =>
  PRIVATE.some((p) => url.pathname === p || url.pathname.startsWith(p.endsWith("/") ? p : `${p}/`));

const isImmutable = (url) =>
  url.pathname.startsWith("/_next/static/") ||
  url.pathname.startsWith("/images/") ||
  /\.(png|svg|webp|woff2?)$/.test(url.pathname);

/** Router payloads: `?_rsc=` varies per build, the file does not. */
const isRouterData = (url, request) => url.pathname.endsWith(".txt") || request.headers.get("RSC") === "1";

/** Only shared, public responses are stored: never `no-store` / `private` ones or anything behind a cookie login. */
function cacheable(response) {
  if (!response.ok || response.type !== "basic") return false;
  const control = response.headers.get("Cache-Control") ?? "";
  return !/\b(no-store|private)\b/i.test(control);
}

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request)) ?? (await cache.match(request, { ignoreSearch: true }));
}

async function store(request, response) {
  if (cacheable(response)) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

/** Pages: fresh from the network when it answers quickly, otherwise the saved copy. */
async function page(request) {
  const network = fetch(request).then((res) => store(request, res));
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {
    /* offline: fall through to the cache */
  }
  const cached = await fromCache(request);
  if (cached) return cached;
  try {
    return await network;
  } catch {
    return (await fromCache(new Request("/"))) ?? Response.error();
  }
}

async function cacheFirst(request) {
  return (await fromCache(request)) ?? store(request, await fetch(request));
}

async function staleWhileRevalidate(request) {
  const cached = await fromCache(request);
  const network = fetch(request)
    .then((res) => store(request, res))
    .catch(() => undefined);
  return cached ?? (await network) ?? Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === "POST" && url.origin === self.location.origin && url.pathname === SHARE_TARGET) {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin) return; // Telegram, the relay etc. stay online-only
  if (url.pathname.startsWith(STREAM_PREFIX)) {
    event.respondWith(stream(request, url, event.clientId));
    return;
  }
  if (request.headers.has("Authorization")) return;
  // Worker scripts load straight from the network. A worker's address becomes the address of the
  // response it got, and an answer from here drops the "#params=" Turbopack's worker loader needs,
  // so the worker would stop at "Missing worker bootstrap config".
  if (request.destination === "worker" || request.destination === "sharedworker") return;

  // Private pages and their router data: network only. Offline, a navigation shows the home page.
  if (isPrivate(url) && SHELL_PRIVATE) {
    if (request.mode === "navigate") event.respondWith(page(request));
    else if (isRouterData(url, request)) event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (isPrivate(url)) {
    if (request.mode === "navigate") {
      event.respondWith(
        fetch(request).catch(async () => (await fromCache(new Request("/"))) ?? Response.error()),
      );
    }
    return;
  }

  if (request.mode === "navigate") event.respondWith(page(request));
  else if (isImmutable(url)) event.respondWith(cacheFirst(request));
  else if (isRouterData(url, request)) event.respondWith(staleWhileRevalidate(request));
  else event.respondWith(fetch(request).catch(async () => (await fromCache(request)) ?? Response.error()));
});
