// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DropError, type DropApi, type RemotePiece } from "./drop-api";
import { dropKey, newKey, openMeta } from "./drop-link";
import { fetchFile, sendFiles } from "./drop-transfer";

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
  const api = {
    putPiece: async (blob: Blob) => {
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
  return { api: api as unknown as DropApi, pieces, files };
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
