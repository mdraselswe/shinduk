import type { AndroidEntry, AndroidMediaInfo, AndroidPlace, AndroidShell } from "./android";
import { androidShell } from "./android";

/**
 * A phone's folders and files for the upload engine, in the shape of the
 * browser's own File System Access objects, as far as the engine uses them.
 */

/** Read at once. Small enough for the message between app and page. */
const CHUNK = 1024 * 1024;
/** What a listing said about a file is believed this long; later the phone is asked again. */
const FRESH_MS = 10_000;

function app(): AndroidShell {
  const shell = androidShell();
  if (!shell) throw new DOMException("Not in the Android app", "NotAllowedError");
  return shell;
}

const gone = (name: string) => new DOMException(`${name} is gone`, "NotFoundError");

async function readRange(place: AndroidPlace, start: number, end: number): Promise<ArrayBuffer> {
  const out = new Uint8Array(end - start);
  for (let at = start; at < end;) {
    const bytes = await app().read(place, at, Math.min(CHUNK, end - at));
    // Shorter than it was listed: it changed meanwhile, and the next look takes it up again.
    if (!bytes.byteLength) throw new DOMException("The file got shorter", "NotReadableError");
    out.set(bytes, at - start);
    at += bytes.byteLength;
  }
  return out.buffer;
}

function rangeStream(
  place: AndroidPlace,
  start: number,
  end: number,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = start;
  return new ReadableStream({
    async pull(controller) {
      if (at >= end) return controller.close();
      const next = Math.min(end, at + CHUNK);
      controller.enqueue(new Uint8Array(await readRange(place, at, next)));
      at = next;
    },
  });
}

/** A start or end as Blob.slice understands it. */
const clamp = (value: number, size: number) =>
  value < 0 ? Math.max(0, size + value) : Math.min(Math.trunc(value), size);

/**
 * Part of a file on the phone. It reads itself, but it must not be handed to a
 * worker, an object URL or IndexedDB: those would see an empty Blob.
 */
class AndroidPart extends Blob {
  constructor(
    private readonly place: AndroidPlace,
    private readonly start: number,
    private readonly end: number,
    type: string,
  ) {
    super([], { type });
    Object.defineProperty(this, "size", { value: Math.max(0, end - start) });
  }
  override arrayBuffer() {
    return readRange(this.place, this.start, this.end);
  }
  override stream() {
    return rangeStream(this.place, this.start, this.end);
  }
  override async text() {
    return new TextDecoder().decode(await this.arrayBuffer());
  }
  override slice(start = 0, end = this.size, type = "") {
    const from = this.start + clamp(start, this.size);
    return new AndroidPart(this.place, from, Math.max(from, this.start + clamp(end, this.size)), type);
  }
}

/** A whole file on the phone; the same rules as AndroidPart. */
export class AndroidFile extends File {
  readonly place: AndroidPlace;
  private readonly whole: AndroidPart;

  constructor(tree: string, entry: AndroidEntry) {
    super([], entry.name, { type: entry.type, lastModified: entry.modified });
    this.place = { tree, doc: entry.doc };
    this.whole = new AndroidPart(this.place, 0, entry.size, entry.type);
    Object.defineProperty(this, "size", { value: entry.size });
  }
  override arrayBuffer() {
    return this.whole.arrayBuffer();
  }
  override stream() {
    return this.whole.stream();
  }
  override text() {
    return this.whole.text();
  }
  override slice(start?: number, end?: number, type?: string) {
    return this.whole.slice(start, end, type);
  }

  /** SHA-256 in base64url, worked out by the phone itself: no bytes travel to the page. */
  hash(): Promise<string> {
    return app().call("hash", this.place);
  }

  /** Date, size in pixels and thumbnail, read by Android, which also opens HEIC and any video. */
  info(kind: string): Promise<AndroidMediaInfo> {
    return app().call("info", { ...this.place, kind });
  }
}

/** Reads something on the phone into memory, for code that needs a real Blob. Others come back as they are. */
export async function inMemory(blob: Blob): Promise<Blob> {
  return blob instanceof AndroidPart || blob instanceof AndroidFile
    ? new Blob([await blob.arrayBuffer()], { type: blob.type })
    : blob;
}

class AndroidFileHandle {
  readonly kind = "file";
  readonly name: string;
  private listedAt = Date.now();

  constructor(
    private readonly tree: string,
    private entry: AndroidEntry,
  ) {
    this.name = entry.name;
  }

  async getFile(): Promise<File> {
    if (Date.now() - this.listedAt > FRESH_MS) {
      const now = await app().call("stat", { tree: this.tree, doc: this.entry.doc });
      if (!now) throw gone(this.name);
      this.entry = now;
      this.listedAt = Date.now();
    }
    return new AndroidFile(this.tree, this.entry);
  }
}

/** What IndexedDB keeps of an AndroidFolder: its fields, without the methods. */
interface StoredFolder {
  kind: "directory";
  name: string;
  tree: string;
  doc: string;
}

export class AndroidFolder implements StoredFolder {
  readonly kind = "directory";

  constructor(
    readonly tree: string,
    readonly doc: string,
    readonly name: string,
  ) {}

  private child(entry: AndroidEntry) {
    return entry.dir
      ? new AndroidFolder(this.tree, entry.doc, entry.name)
      : new AndroidFileHandle(this.tree, entry);
  }

  async *values() {
    for (const entry of await app().call("list", { tree: this.tree, doc: this.doc })) yield this.child(entry);
  }

  private async find(name: string, dir: boolean): Promise<AndroidEntry> {
    const entries = await app().call("list", { tree: this.tree, doc: this.doc });
    const found = entries.find((e) => e.name === name && e.dir === dir);
    if (!found) throw gone(name);
    return found;
  }

  async getDirectoryHandle(name: string) {
    return new AndroidFolder(this.tree, (await this.find(name, true)).doc, name);
  }

  async getFileHandle(name: string) {
    return new AndroidFileHandle(this.tree, await this.find(name, false));
  }

  async queryPermission(): Promise<PermissionState> {
    return (await app().call("allowed", { tree: this.tree })) ? "granted" : "prompt";
  }

  /** Android has no question to ask again; the person chooses the folder once more. */
  requestPermission(): Promise<PermissionState> {
    return this.queryPermission();
  }

  /** The way from here to a folder inside, as the browser's own gives it. Android's ids for storage folders are paths. */
  resolve(other: unknown): Promise<string[] | null> {
    if (!isStoredFolder(other)) return Promise.resolve(null);
    if (other.doc === this.doc) return Promise.resolve([]);
    const inside = this.doc.endsWith(":") ? this.doc : `${this.doc}/`;
    return Promise.resolve(
      other.doc.startsWith(inside) ? other.doc.slice(inside.length).split("/").filter(Boolean) : null,
    );
  }

  isSameEntry(other: unknown): Promise<boolean> {
    return Promise.resolve(isStoredFolder(other) && other.tree === this.tree && other.doc === this.doc);
  }
}

function isStoredFolder(value: unknown): value is StoredFolder {
  return typeof value === "object" && value !== null && "tree" in value && "doc" in value;
}

/** A folder read back from IndexedDB: a phone's folder gets its methods again, a browser's is left as it is. */
export function reviveFolder(handle: FileSystemDirectoryHandle): FileSystemDirectoryHandle {
  if (!isStoredFolder(handle)) return handle;
  return new AndroidFolder(handle.tree, handle.doc, handle.name) as unknown as FileSystemDirectoryHandle;
}

/** Gives up the access to a folder that is no longer backed up. */
export async function forgetFolder(handle: FileSystemDirectoryHandle): Promise<void> {
  if (isStoredFolder(handle)) await androidShell()?.call("forgetFolder", { tree: handle.tree });
}
