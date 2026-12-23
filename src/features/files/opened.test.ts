// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryDb, type FileEntry } from "@/features/library";
import { fetchAhead, mayFetchAhead, pictureBlob } from "./opened";
import { forgetOpened, tooMuch } from "./opened-store";

const { fileBlob } = vi.hoisted(() => ({ fileBlob: vi.fn<(entry: { name: string }) => Promise<Blob>>() }));
vi.mock("./file-io", () => ({ fileBlob }));

/** Cache Storage, as much of it as is used here. */
const boxes = new Map<string, Map<string, Response>>();
const fakeCaches = {
  has: (name: string) => Promise.resolve(boxes.has(name)),
  delete: (name: string) => Promise.resolve(boxes.delete(name)),
  open: (name: string) => {
    const box = boxes.get(name) ?? new Map<string, Response>();
    boxes.set(name, box);
    return Promise.resolve({
      match: (path: string) => Promise.resolve(box.get(path)?.clone()),
      put: (path: string, response: Response) => Promise.resolve(void box.set(path, response)),
      delete: (path: string) => Promise.resolve(box.delete(path)),
      keys: () => Promise.resolve([...box.keys()].map((path) => ({ url: `https://x.test${path}` }))),
    });
  },
};

const entry = (id: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "phone",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: id.length,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: id,
  quick: id,
  parts: [],
  vault: false,
  uploadedAt: 1,
  trashedAt: null,
  favorite: false,
  ...patch,
});
const open = async (file: FileEntry) =>
  (await pictureBlob(file, { signal: new AbortController().signal, onProgress: () => undefined })).text();
const keptPaths = () => [...boxes.values()].flatMap((box) => [...box.keys()]);

let user = 900;
beforeEach(() => {
  boxes.clear();
  const saved = new Map<string, string>();
  vi.stubGlobal("caches", fakeCaches);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  fileBlob.mockReset();
  fileBlob.mockImplementation((e) => Promise.resolve(new Blob([e.name.replace(".jpg", "")])));
  libraryDb((user += 1));
});

describe("photos opened before", () => {
  it("come from this device the second time", async () => {
    const photo = entry("sea");
    await libraryDb().files.put(photo);
    expect(await open(photo)).toBe("sea");
    await vi.waitFor(() => expect(keptPaths()).toEqual(["/__opened/sea"]));
    expect(await open(photo)).toBe("sea");
    expect(fileBlob).toHaveBeenCalledTimes(1);
    await forgetOpened(["sea"]);
    expect(await open(photo)).toBe("sea");
    expect(fileBlob).toHaveBeenCalledTimes(2);
  });

  it("never keeps a vault photo, or half a picture", async () => {
    const secret = entry("secret", { vault: true });
    const cut = entry("cut", { size: 999 });
    await libraryDb().files.bulkPut([secret, cut]);
    await open(secret);
    await open(cut);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(keptPaths()).toEqual([]);
  });

  it("shows the next photo from what was fetched ahead", async () => {
    const next = entry("next");
    await libraryDb().files.put(next);
    const early = fetchAhead(next);
    expect(await open(next)).toBe("next");
    await early;
    expect(fileBlob).toHaveBeenCalledTimes(1);
  });
});

describe("tooMuch", () => {
  it("lets the longest unopened go first", () => {
    const list = { old: { size: 5, at: 1 }, mid: { size: 5, at: 2 }, fresh: { size: 5, at: 3 } };
    expect(tooMuch(list, 15)).toEqual([]);
    expect(tooMuch(list, 9)).toEqual(["old", "mid"]);
  });
});

describe("mayFetchAhead", () => {
  it("stays off mobile data, and off when a phone can't tell", () => {
    const on = { type: "wifi", saveData: false, phone: true };
    expect(mayFetchAhead(on)).toBe(true);
    expect(mayFetchAhead({ ...on, saveData: true })).toBe(false);
    expect(mayFetchAhead({ ...on, type: "cellular" })).toBe(false);
    expect(mayFetchAhead({ ...on, type: undefined })).toBe(false);
    expect(mayFetchAhead({ ...on, type: undefined, phone: false })).toBe(true);
  });
});
