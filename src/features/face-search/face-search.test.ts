import { describe, expect, it, vi } from "vitest";
import { similarity } from "@/lib/faces/match";
import { buildIndex, type FacePhoto } from "./build";
import { decodeIndex, encodeIndex, type FaceIndex } from "./face-index";
import { searchIndex } from "./search";

/** A descriptor: spread-out numbers, the same for the same seed; `noise` makes it a little less alike. */
function face(seed: number, noise = 0): Float32Array {
  let n = seed * 7919 + 17;
  return Float32Array.from({ length: 1024 }, (_, i) => {
    n = (n * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (n / 2_147_483_648 - 0.5) * 0.8 + noise * Math.sin(i * 7);
  });
}

describe("the face index", () => {
  it("keeps files and descriptors, squeezed but as alike as before", () => {
    const index: FaceIndex = new Map([
      ["a", [face(1), face(2)]],
      ["b", []],
      ["c", [face(3)]],
    ]);
    const back = decodeIndex(encodeIndex(index));
    expect([...(back?.keys() ?? [])]).toEqual(["a", "b", "c"]);
    expect(back?.get("b")).toEqual([]);
    const other = back?.get("c")?.[0] ?? new Float32Array();
    expect(Math.abs(similarity(face(3), face(1)) - similarity(other, face(1)))).toBeLessThanOrEqual(0.01);
    expect(similarity(other, face(3))).toBeGreaterThan(0.95);
  });

  it("reads nothing from other bytes", () => {
    expect(decodeIndex(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("finds the photos a face is in, the surest first", () => {
    const index: FaceIndex = new Map([
      ["stranger", [face(40)]],
      ["me", [face(9), face(1, 0.2)]],
      ["me-too", [face(1)]],
    ]);
    const found = searchIndex(index, face(1));
    expect(found.sure).toEqual(["me-too", "me"]);
    expect(found.maybe).toEqual([]);
  });
});

describe("building the index", () => {
  const photo = (id: string, ok = true): FacePhoto => ({
    id,
    load: () => Promise.resolve(ok ? new Blob([id]) : null),
  });
  const run = async (photos: FacePhoto[], have: FaceIndex | null) => {
    const saved: FaceIndex[] = [];
    const find = vi.fn(() => Promise.resolve([face(1)]));
    const result = await buildIndex({
      photos,
      have,
      find,
      save: (index) => {
        saved.push(new Map(index));
        return Promise.resolve();
      },
      onProgress: () => undefined,
      signal: new AbortController().signal,
    });
    return { saved, find, result };
  };

  it("looks only at new photos and drops those no longer shown", async () => {
    const { saved, find, result } = await run(
      [photo("kept"), photo("new"), photo("offline", false)],
      new Map([
        ["kept", []],
        ["gone", [face(2)]],
      ]),
    );
    expect(find).toHaveBeenCalledTimes(1);
    expect([...(saved.at(-1)?.keys() ?? [])]).toEqual(["kept", "new"]);
    expect(result).toEqual({ missed: 1, full: false });
  });

  it("saves nothing when nothing changed", async () => {
    const { saved, find } = await run([photo("kept")], new Map([["kept", []]]));
    expect(find).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });
});
