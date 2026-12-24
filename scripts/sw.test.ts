// @vitest-environment node
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

/** The service worker's install step, run against a made-up site and cache storage. */
const template = readFileSync("scripts/sw.template.js", "utf8");
const hashOf = (body: string) => createHash("sha256").update(body).digest("hex").slice(0, 16);
type Files = Record<string, string>;

let storage: Map<string, Map<string, Response>>;
let downloads: string[];
/** Files whose first request never gets an answer. */
const hangsOnce = new Set<string>();

const caches = {
  keys: () => Promise.resolve([...storage.keys()]),
  delete: (name: string) => Promise.resolve(storage.delete(name)),
  open: (name: string) => {
    const entries = storage.get(name) ?? new Map<string, Response>();
    storage.set(name, entries);
    return Promise.resolve({
      match: (url: string) => Promise.resolve(entries.get(url)?.clone()),
      put: (url: string, response: Response) => Promise.resolve(void entries.set(url, response)),
    });
  },
};

async function install(version: string, files: Files, onUse: Files = {}, served: Files = files) {
  const list = (f: Files) => JSON.stringify(Object.entries(f).map(([url, body]) => [url, hashOf(body)]));
  const code = template
    .replace("__VERSION__", version)
    .replace("__PRECACHE__", () => list(files))
    .replace("__KEPT_ON_USE__", () => list(onUse))
    .replace("__PRIVATE__", "[]")
    .replace("__SHELL_PRIVATE__", "true")
    .replace("[25000,", "[20,");
  const handlers = new Map<string, (event: { waitUntil: (job: Promise<unknown>) => void }) => void>();
  const self = {
    addEventListener: (type: string, handler: never) => handlers.set(type, handler),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
    location: { origin: "https://example.test" },
  };
  const fetch = (url: string, { signal }: { signal: AbortSignal }) => {
    downloads.push(url);
    if (hangsOnce.delete(url))
      return new Promise<Response>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    const body = served[url];
    return Promise.resolve(new Response(body ?? "", { status: body === undefined ? 404 : 200 }));
  };
  runInNewContext(code, {
    self,
    caches,
    fetch,
    crypto: webcrypto,
    Uint8Array,
    URL,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  for (const step of ["install", "activate"]) {
    const jobs: Promise<unknown>[] = [];
    handlers.get(step)?.({ waitUntil: (job) => jobs.push(job) });
    await Promise.all(jobs);
  }
}

type Answer = { working?: true; ok?: boolean; bytes?: Uint8Array };
/** Asks the service worker for a piece of a video, with these tabs open. */
async function play(tabs: { id: string; answer?: (reply: (a: Answer) => void) => void }[], clientId: string) {
  const asked: string[] = [];
  const clients = tabs.map(({ id, answer }) => ({
    id,
    postMessage: (_message: unknown, [port]: MessagePort[]) => {
      asked.push(id);
      answer?.((a) => port?.postMessage(a));
    },
  }));
  const handlers = new Map<string, (event: object) => void>();
  const self = {
    addEventListener: (type: string, handler: never) => handlers.set(type, handler),
    clients: { matchAll: () => Promise.resolve(clients) },
    location: { origin: "https://example.test" },
  };
  const code = template
    .replace("__PRECACHE__", "[]")
    .replace("__KEPT_ON_USE__", "[]")
    .replace("__PRIVATE__", "[]")
    .replace("__SHELL_PRIVATE__", "true")
    .replace("TAB_SILENCE_MS = 2000", "TAB_SILENCE_MS = 20");
  runInNewContext(code, { self, caches, URL, Response, MessageChannel, setTimeout, clearTimeout });
  let response: Promise<Response> | undefined;
  handlers.get("fetch")?.({
    request: new Request("https://example.test/__stream/video/?size=3&type=video/mp4"),
    clientId,
    respondWith: (r: Promise<Response>) => (response = r),
  });
  return { status: (await response)?.status, asked };
}

describe("videos with several tabs open", () => {
  const answers = (reply: (a: Answer) => void) => {
    reply({ working: true });
    reply({ ok: true, bytes: new Uint8Array(3) });
  };

  it("asks the tab that plays first, and nobody else", async () => {
    expect(await play([{ id: "other" }, { id: "mine", answer: answers }], "mine")).toEqual({
      status: 206,
      asked: ["mine"],
    });
  });

  it("doesn't wait a minute for a tab that is silent or can't", async () => {
    const cannot = (reply: (a: Answer) => void) => reply({ ok: false });
    const tabs = [{ id: "asleep" }, { id: "cannot", answer: cannot }, { id: "awake", answer: answers }];
    expect(await play(tabs, "asleep")).toEqual({ status: 206, asked: ["asleep", "cannot", "awake"] });
    expect((await play([{ id: "cannot", answer: cannot }], "cannot")).status).toBe(503);
  });
});

const saved = async (version: string, url: string) =>
  storage.get(`site-${version}`)?.get(url)?.clone().text();

describe("the service worker's offline copy", () => {
  beforeEach(() => {
    storage = new Map();
    downloads = [];
  });

  it("downloads everything once, and only what changed in an update", async () => {
    await install("1", { "/": "home 1", "/a.js": "a", "/b.js": "b" });
    expect(downloads.sort()).toEqual(["/", "/a.js", "/b.js"]);
    downloads = [];
    await install("2", { "/": "home 2", "/a.js": "a", "/c.js": "c" });
    expect(downloads.sort()).toEqual(["/", "/c.js"]);
    expect([...storage.keys()]).toEqual(["site-2"]);
    expect([...(storage.get("site-2")?.keys() ?? [])].sort()).toEqual(["/", "/a.js", "/c.js"]);
    expect(await saved("2", "/")).toBe("home 2");
  });

  it("asks again for a file that never came, instead of waiting for ever", async () => {
    hangsOnce.add("/b.js");
    await install("1", { "/a.js": "a", "/b.js": "b" });
    expect(downloads.filter((url) => url === "/b.js")).toHaveLength(2);
    expect(await storage.get("site-1")?.get("/b.js")?.clone().text()).toBe("b");
  });

  it("does not trust an old copy whose content is different", async () => {
    await install("1", { "/": "home" });
    storage.get("site-1")?.set("/", new Response("something else"));
    await install("2", { "/": "home" });
    expect(await saved("2", "/")).toBe("home");
  });

  it("keeps a big file once it was used, and never fetches it ahead", async () => {
    await install("1", { "/": "home" }, { "/heic.js": "big" });
    expect(downloads).toEqual(["/"]);
    storage.get("site-1")?.set("/heic.js", new Response("big"));
    await install("2", { "/": "home" }, { "/heic.js": "big" });
    expect(await saved("2", "/heic.js")).toBe("big");
    expect(downloads).toEqual(["/"]);
  });

  it("keeps the old copy when an update can't be completed", async () => {
    await install("1", { "/": "home" });
    await expect(install("2", { "/": "new", "/gone.js": "x" }, {}, { "/": "new" })).rejects.toThrow("404");
    expect(await saved("1", "/")).toBe("home");
  });
});
