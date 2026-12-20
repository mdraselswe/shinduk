// @vitest-environment node
import { describe, expect, it } from "vitest";
import { restAfter, touches } from "./use-live";

describe("touches", () => {
  it("matches Dexie change keys by table", () => {
    const parts = { "idb://shinduk-library-1/queue/state": {}, "idb://shinduk-library-1/queue/": {} };
    expect(touches(parts, ["queue"])).toBe(true);
    expect(touches(parts, ["files", "sources"])).toBe(false);
    expect(touches({ "idb://shinduk-library-1/files/:dels": {} }, ["files"])).toBe(true);
  });
});

describe("restAfter", () => {
  it("keeps the asked pace for quick queries and slows down slow ones", () => {
    expect(restAfter(700, 20)).toBe(700);
    expect(restAfter(700, 1000)).toBe(4000);
  });
});
