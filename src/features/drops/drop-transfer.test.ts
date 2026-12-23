// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DropError, passHeader, type DropApi, type RemotePiece } from "./drop-api";
import { DROP_PIECE, dropKey, newKey, openMeta } from "./drop-link";
import { fetchFile, forgetUpload, newMemory, sendFiles, withoutThere } from "./drop-transfer";

interface Added {
  id: string;
  meta: string;
  size: number;
  pieces: RemotePiece[];
}

function fakeApi(slowDownOnce = false) {
  const pieces = new Map<string, Uint8Array>();
  const files: Added[] = [];
  let slow = slowDownOnce;
  const state = { full: Infinity };
  const api = {
    dropPiece: (id: string) => {
      pieces.delete(id);
      return Promise.resolve({ ok: true });
    },
    putPiece: async (blob: Blob) => {
      if (pieces.size >= state.full) throw new DropError("quota", 413);
      if (slow) {
        slow = false;
        throw new DropError("slow_down", 429, 0);
      }
      const id = `p${String(pieces.size)}`;
      pieces.set(id, new Uint8Array(await blob.arrayBuffer()));
      return { piece: id, size: blob.size };
    },
    addFile: (file: Added) => {
      files.push(file);
      return Promise.resolve({ ok: true });
    },
    piece: (id: string, range?: { offset: number; length: number }) => {
      const all = pieces.get(id) ?? new Uint8Array();
      return Promise.resolve(range ? all.slice(range.offset, range.offset + range.length) : all);
    },
  };
  return { api: api as unknown as DropApi, pieces, files, state };
}

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);

describe("sending files into a shared folder", () => {
  it("packs small files into one piece and gets each back intact", async () => {
    const key = await dropKey(newKey());
    const { api, pieces, files } = fakeApi();
    const outgoing = [1, 2, 3].map((n) => ({
      file: new File([bytes(1000 * n, n)], `f${String(n)}.txt`, { type: "text/plain", lastModified: 5 }),
      folder: n === 3 ? "Trip/Day 1" : "",
    }));
    const progress: number[] = [];
    expect(await sendFiles(api, key, outgoing, (p) => progress.push(p.done))).toBe(3);
    expect(pieces.size).toBe(1);
    expect(files).toHaveLength(3);
    for (const [i, added] of files.entries()) {
      const meta = await openMeta(added.meta, key);
      expect(meta.n).toBe(`f${String(i + 1)}.txt`);
      const back = await fetchFile(api, added, key, meta.t);
      expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes(1000 * (i + 1), i + 1));
    }
    expect((await openMeta(files[2]?.meta ?? "", key)).p).toBe("Trip/Day 1");
    expect(progress.at(-1)).toBeGreaterThan(0);
  });

  it("splits a big file into pieces and waits when Telegram asks", async () => {
    const key = await dropKey(newKey());
    const { api, pieces, files } = fakeApi(true);
    const big = bytes(9 * 1024 * 1024, 7);
    await sendFiles(api, key, [{ file: new File([big], "big.bin"), folder: "" }], () => undefined);
    expect(pieces.size).toBe(1);
    const added = files[0];
    if (!added) throw new Error("no file");
    const back = await fetchFile(api, added, key, "application/octet-stream");
    expect(back.size).toBe(big.byteLength);
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(big);
  }, 30_000);

  it("carries on after it stopped, without sending what is there again", async () => {
    const key = await dropKey(newKey());
    const { api, pieces, files, state } = fakeApi();
    const big = bytes(DROP_PIECE + 2 * 1024 * 1024, 3);
    const outgoing = [
      { file: new File([bytes(9 * 1024 * 1024, 1)], "a.bin"), folder: "" },
      { file: new File([big], "b.bin"), folder: "" },
    ];
    const memory = newMemory();
    state.full = 2;
    await expect(sendFiles(api, key, outgoing, () => undefined, undefined, memory)).rejects.toThrow("quota");
    expect(files).toHaveLength(1);
    expect(memory.done.size).toBe(1);
    const rest = outgoing.filter((o) => !memory.done.has(o.file));
    state.full = Infinity;
    expect(await sendFiles(api, key, rest, () => undefined, undefined, memory)).toBe(1);
    // One for a.bin, two for b.bin: its first piece went only once, and it opens.
    expect(pieces.size).toBe(3);
    const added = files[1];
    if (!added) throw new Error("no file");
    const back = new Uint8Array(await (await fetchFile(api, added, key, "x/y")).arrayBuffer());
    expect(back.byteLength).toBe(big.byteLength);
    expect(Buffer.compare(back, big)).toBe(0);
  }, 30_000);

  it("gives back the pieces of an upload that was given up", async () => {
    const key = await dropKey(newKey());
    const { api, pieces, state } = fakeApi();
    const memory = newMemory();
    state.full = 1;
    const file = new File([bytes(DROP_PIECE + 1024, 3)], "b.bin");
    await expect(
      sendFiles(api, key, [{ file, folder: "" }], () => undefined, undefined, memory),
    ).rejects.toThrow("quota");
    expect(pieces.size).toBe(1);
    await forgetUpload(api, memory);
    expect(pieces.size).toBe(0);
  }, 30_000);

  it("leaves out files that are there already", () => {
    const file = (name: string, size: number) => new File([bytes(size, 1)], name, { lastModified: 9 });
    const outgoing = [
      { file: file("a.jpg", 10), folder: "Trip/" },
      { file: file("a.jpg", 11), folder: "Trip" },
      { file: file("b.jpg", 10), folder: "" },
    ];
    const there = [
      { name: "a.jpg", folder: "Trip", size: 10, modified: 9 },
      { name: "b.jpg", folder: "Trip", size: 10, modified: 9 },
    ];
    expect(withoutThere(outgoing, there)).toEqual(outgoing.slice(1));
  });

  it("sends any password in a header", () => {
    expect(passHeader("sesame 12")).toBe("sesame 12");
    for (const pass of ["সিন্দুক", " space ", "utf8:x"])
      expect(decodeURIComponent(passHeader(pass).slice(5))).toBe(pass);
  });

  it("stops when asked", async () => {
    const key = await dropKey(newKey());
    const { api } = fakeApi();
    const stop = new AbortController();
    stop.abort();
    await expect(
      sendFiles(api, key, [{ file: new File(["x"], "x"), folder: "" }], () => undefined, stop.signal),
    ).rejects.toThrow();
  });
});
