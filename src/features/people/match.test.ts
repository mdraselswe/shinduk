import { describe, expect, it } from "vitest";
import { addToMean, closest, mergeMeans, SAME_PERSON, similarity } from "./match";

/** A made-up descriptor: repeatable random numbers about the size of real ones. */
const face = (seed: number, noise = 0) => {
  let s = seed * 7919;
  const next = () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648 - 0.5;
  };
  return Float32Array.from({ length: 1024 }, (_, i) => next() * 0.8 + Math.cos(i * 7) * noise);
};

describe("similarity", () => {
  it("is 1 for the same face and lower for different ones", () => {
    const a = face(1);
    expect(similarity(a, a)).toBe(1);
    expect(similarity(a, face(1, 0.001))).toBeGreaterThan(SAME_PERSON);
    expect(similarity(a, face(2))).toBeLessThan(SAME_PERSON);
  });

  it("matches the Human library's numbers for a known pair", () => {
    // distance = 25 * Σd² ; similarity = (1 - √distance/100 - 0.2) / 0.6
    const a = new Float32Array(1024).fill(0);
    const b = new Float32Array(1024).fill(0.1);
    // Σd² = 10.24 → distance 256 → √ = 16 → (1 - 0.16 - 0.2) / 0.6 ≈ 1.07 → clamped to 1
    expect(similarity(a, b)).toBe(1);
    const c = new Float32Array(1024).fill(0.5);
    // Σd² = 256 → distance 6400 → √ = 80 → (1 - 0.8 - 0.2) / 0.6 = 0
    expect(similarity(a, c)).toBe(0);
  });
});

describe("closest", () => {
  it("finds the most alike person above the line, or nobody", () => {
    const people = [
      { id: "a", centroid: face(1) },
      { id: "b", centroid: face(2) },
    ];
    expect(closest(face(2, 0.0005), people)?.person.id).toBe("b");
    expect(closest(face(3), people)).toBeNull();
  });
});

describe("means", () => {
  it("adds a face to an average and merges two averages by weight", () => {
    expect([...addToMean([1, 1], 1, [3, 5])]).toEqual([2, 3]);
    expect([...mergeMeans([0, 0], 3, [4, 8], 1)]).toEqual([1, 2]);
  });
});
