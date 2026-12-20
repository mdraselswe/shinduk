import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AndroidEntry, AndroidPort } from "./android";

const BYTES = Uint8Array.from({ length: 2_500_000 }, (_, i) => i % 251);
const photo: AndroidEntry = {
  doc: "primary:DCIM/Camera/a.jpg",
  name: "a.jpg",
  dir: false,
  type: "image/jpeg",
  size: BYTES.length,
  modified: 1000,
};

/** The phone's end, as Bridge.kt answers. */
class Phone implements AndroidPort {
  onmessage: AndroidPort["onmessage"] = null;
  calls: string[] = [];
  saved: number[] = [];
  entry: AndroidEntry | null = photo;
  /** Files made here, by the folder's doc. */
  made: AndroidEntry[] = [];
  asked: { call: string; args: object }[] = [];

  postMessage(message: string | ArrayBuffer) {
    queueMicrotask(() => this.onmessage?.({ data: this.answer(message) }));
  }

  private answer(message: string | ArrayBuffer): string | ArrayBuffer {
    if (typeof message !== "string") {
      this.saved.push(...new Uint8Array(message, 8));
      return JSON.stringify({ id: new DataView(message).getInt32(0), result: null });
    }
    const { id, call, args } = JSON.parse(message) as {
      id: number;
      call: string;
      args: { doc?: string; start: number; length: number };
    };
    this.calls.push(call);
    this.asked.push({ call, args });
    if (call === "read") {
      const bytes = BYTES.slice(args.start, args.start + args.length);
      const out = new Uint8Array(4 + bytes.length);
      new DataView(out.buffer).setInt32(0, id);
      out.set(bytes, 4);
      return out.buffer;
    }
    const results: Record<string, unknown> = {
      pickFolder: { tree: "content://tree", doc: "primary:DCIM", name: "DCIM" },
      list: args.doc?.endsWith("Camera")
        ? [this.entry, ...this.made]
        : [{ ...photo, doc: "primary:DCIM/Camera", name: "Camera", dir: true }],
      stat: args.doc?.endsWith("new.jpg") ? { ...photo, doc: args.doc, name: "new.jpg" } : this.entry,
      makeFolder: { ...photo, doc: "primary:DCIM/Eid", name: "Eid", dir: true },
      create: 8,
      allowChanges: true,
      hash: "abc",
      save: 7,
      saved: "content://x/tree/primary%3ADCIM/document/primary%3ADCIM%2FCamera%2Fnew.jpg",
      allowed: true,
    };
    if (call === "info") return JSON.stringify({ id, error: "NotAllowedError" });
    return JSON.stringify({ id, result: results[call] ?? null });
  }
}

let phone: Phone;
async function load() {
  const [android, files, browser] = await Promise.all([
    import("./android"),
    import("./android-files"),
    import("./android-browser"),
  ]);
  browser.prepareAndroid();
  return { ...android, ...files };
}

beforeEach(() => {
  vi.resetModules();
  phone = new Phone();
  window.shindukAndroid = phone;
});
afterEach(() => {
  delete window.shindukAndroid;
  vi.useRealTimers();
});

const pick = () =>
  (
    window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }
  ).showDirectoryPicker();

describe("the Android app's folders", () => {
  it("are walked and read like a browser's, in pieces", async () => {
    await load();
    const camera = await (await pick()).getDirectoryHandle("Camera");
    const file = await (await camera.getFileHandle("a.jpg")).getFile();
    expect([file.name, file.size, file.lastModified]).toEqual(["a.jpg", BYTES.length, 1000]);
    const whole = new Uint8Array(await file.arrayBuffer());
    expect(Buffer.compare(whole, BYTES)).toBe(0);
    expect(phone.calls.filter((c) => c === "read")).toHaveLength(3);
    const part = file.slice(100, 2_000_000).slice(50, 60);
    expect(part.size).toBe(10);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([...BYTES.slice(150, 160)]);
    expect((await file.slice(-5).arrayBuffer()).byteLength).toBe(5);
  });

  it("come back to life from the database", async () => {
    const { reviveFolder } = await load();
    const folder = await pick();
    const stored = structuredClone(folder);
    expect(await reviveFolder(stored).isSameEntry(folder)).toBe(true);
    const camera = await reviveFolder(stored).getDirectoryHandle("Camera");
    expect(camera.name).toBe("Camera");
    expect(await folder.resolve(camera)).toEqual(["Camera"]);
    expect(await camera.resolve(folder)).toBeNull();
  });

  it("ask the phone again after a while, and notice a file that is gone", async () => {
    await load();
    const camera = await (await pick()).getDirectoryHandle("Camera");
    const handle = await camera.getFileHandle("a.jpg");
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    phone.entry = { ...photo, size: 5 };
    expect((await handle.getFile()).size).toBe(5);
    vi.spyOn(Date, "now").mockReturnValue(now + 120_000);
    phone.entry = null;
    await expect(handle.getFile()).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("take new files, under another name until they are whole", async () => {
    await load();
    const folder = await pick();
    const camera = await folder.getDirectoryHandle("Camera");
    phone.made = [
      { ...photo, doc: "left", name: "new.jpg.shinduk.part" },
      { ...photo, doc: "empty", name: "new.jpg", size: 0 },
    ];
    const out = await (await camera.getFileHandle("new.jpg", { create: true })).createWritable();
    await out.write(new TextEncoder().encode("hello"));
    await out.close();
    expect(new TextDecoder().decode(new Uint8Array(phone.saved))).toBe("hello");
    const of = (call: string) => phone.asked.filter((a) => a.call === call).map((a) => a.args);
    expect(of("delete")).toMatchObject([{ doc: "left" }]);
    expect(of("create")).toMatchObject([{ name: "new.jpg", replaces: "empty" }]);
    // It is there now, without listing the folder again.
    expect((await (await camera.getFileHandle("new.jpg")).getFile()).size).toBe(BYTES.length);
    expect(phone.calls.filter((c) => c === "list")).toHaveLength(2);
    expect((await folder.getDirectoryHandle("Eid", { create: true })).name).toBe("Eid");
    await folder.getDirectoryHandle("Eid");
    expect(of("makeFolder")).toHaveLength(1);
  });

  it("delete the very file that was looked at, and never a folder", async () => {
    await load();
    const folder = await pick();
    await expect(folder.removeEntry("Camera")).rejects.toMatchObject({ name: "TypeMismatchError" });
    const camera = await folder.getDirectoryHandle("Camera");
    await camera.removeEntry("a.jpg");
    expect(phone.asked.at(-1)).toMatchObject({
      call: "delete",
      args: { doc: photo.doc, size: photo.size, modified: photo.modified },
    });
    await expect(camera.getFileHandle("a.jpg")).rejects.toMatchObject({ name: "NotFoundError" });
  });

  it("pass on why the phone refused", async () => {
    const { AndroidFile } = await load();
    await expect(new AndroidFile("content://tree", photo).info("photo")).rejects.toMatchObject({
      name: "NotAllowedError",
    });
  });
});

describe("the Android app's save and share windows", () => {
  it("write a saved file in order", async () => {
    await load();
    const { showSaveFilePicker } = window as unknown as {
      showSaveFilePicker: (o: { suggestedName: string }) => Promise<FileSystemFileHandle>;
    };
    const out = await (await showSaveFilePicker({ suggestedName: "a.txt" })).createWritable();
    await new Response("hello").body?.pipeTo(out);
    expect(new TextDecoder().decode(new Uint8Array(phone.saved))).toBe("hello");
    expect(phone.calls.slice(-1)).toEqual(["saved"]);
  });

  it("tell listeners about events", async () => {
    const { androidShell } = await load();
    const heard = vi.fn();
    const stop = androidShell()?.on("sync", heard);
    phone.onmessage?.({ data: '{"event":"sync"}' });
    stop?.();
    phone.onmessage?.({ data: '{"event":"sync"}' });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
