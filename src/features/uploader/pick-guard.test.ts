import { describe, expect, it } from "vitest";
import { markPicking, pickEnded, PICK_WINDOW_MS, takeLostPick } from "./pick-guard";

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
};

describe("pick guard", () => {
  it("finds a pick the page never finished, once", () => {
    const store = memory();
    markPicking(1000, store);
    expect(takeLostPick(1000 + 60_000, store)).toBe(true);
    expect(takeLostPick(1000 + 60_000, store)).toBe(false);
  });

  it("forgets a pick that ended", () => {
    const store = memory();
    markPicking(1000, store);
    pickEnded(store);
    expect(takeLostPick(2000, store)).toBe(false);
  });

  it("ignores an old or broken note", () => {
    const store = memory();
    markPicking(1000, store);
    expect(takeLostPick(1000 + PICK_WINDOW_MS, store)).toBe(false);
    store.setItem("shinduk.picking", "nonsense");
    expect(takeLostPick(5000, store)).toBe(false);
  });

  it("works without storage", () => {
    expect(() => markPicking(1, null)).not.toThrow();
    expect(takeLostPick(1, null)).toBe(false);
  });
});
