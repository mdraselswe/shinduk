// @vitest-environment node
import { describe, expect, it } from "vitest";
import { differenceHash, hashDistance, LOOK_H, LOOK_W, lookAlikeGroups, toGrey } from "./look-alike";

/** A 9×8 grey picture from a function of x and y. */
const picture = (f: (x: number, y: number) => number) =>
  Array.from({ length: LOOK_W * LOOK_H }, (_, i) => f(i % LOOK_W, Math.floor(i / LOOK_W)));

const scene = picture((x, y) => (Math.sin(x * 1.7 + y) * 80 + Math.cos(y * 2.3 - x) * 60 + 128) | 0);
const other = picture((x, y) => (Math.cos(x * 0.9 - y * 1.3) * 90 + Math.sin(x * y) * 40 + 128) | 0);
const flipBits = (hash: string, count: number) => {
  let out = hash;
  for (let n = 0; n < count; n += 1) {
    const at = n * 3;
    const digit = parseInt(out.charAt(at), 16) ^ 1;
    out = out.slice(0, at) + digit.toString(16) + out.slice(at + 1);
  }
  return out;
};

describe("look-alike photos", () => {
  it("hashes a picture the same after a slight change in brightness", () => {
    const a = differenceHash(scene);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(differenceHash(scene.map((v) => v * 0.9 + 5))).toBe(a);
    expect(hashDistance(a, differenceHash(other))).toBeGreaterThan(10);
  });

  it("turns colour into grey", () => {
    expect(toGrey([255, 255, 255, 255, 0, 0, 0, 255])).toEqual([255, 0]);
  });

  it("groups hashes a few bits apart, and only those", () => {
    const a = differenceHash(scene);
    const b = differenceHash(other);
    const groups = lookAlikeGroups([
      { id: "a", hash: a, ratio: 1.5 },
      { id: "a-small", hash: flipBits(a, 3), ratio: 1.5 },
      { id: "a-far", hash: flipBits(a, 5), ratio: 1.49 },
      { id: "a-crop", hash: a, ratio: 1 },
      { id: "b", hash: b },
      { id: "plain-1", hash: "0000000000000000" },
      { id: "plain-2", hash: "0000000000000000" },
    ]);
    expect(groups).toEqual([["a", "a-small", "a-far"]]);
  });

  it("joins a chain into one group", () => {
    const a = differenceHash(scene);
    const groups = lookAlikeGroups([
      { id: "1", hash: a },
      { id: "2", hash: flipBits(a, 4) },
      { id: "3", hash: flipBits(flipBits(a, 4), 0) },
    ]);
    expect(groups).toHaveLength(1);
  });
});
