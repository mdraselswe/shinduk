// @vitest-environment node
import { describe, expect, it } from "vitest";
import { touches } from "./use-live";

describe("touches", () => {
  it("matches Dexie change keys by table", () => {
    const parts = { "idb://shinduk-library-1/queue/state": {}, "idb://shinduk-library-1/queue/": {} };
    expect(touches(parts, ["queue"])).toBe(true);
    expect(touches(parts, ["files", "sources"])).toBe(false);
    expect(touches({ "idb://shinduk-library-1/files/:dels": {} }, ["files"])).toBe(true);
  });
});
