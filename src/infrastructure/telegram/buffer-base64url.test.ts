import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { addBase64Url } from "./buffer-base64url";

// The polyfill Next bundles for the browser (it ships without type declarations).
const { Buffer: Polyfill } = createRequire(import.meta.url)("next/dist/compiled/buffer") as {
  Buffer: typeof Buffer;
};

describe("addBase64Url", () => {
  it("teaches the browser buffer polyfill the base64url encoding", () => {
    expect(Polyfill.isEncoding("base64url")).toBe(false);
    addBase64Url(Polyfill as unknown as Parameters<typeof addBase64Url>[0]);

    const bytes = new Uint8Array([251, 255, 191, 0, 1, 2, 62, 63]);
    const encoded = Polyfill.from(bytes).toString("base64url");
    expect(encoded).toBe(Buffer.from(bytes).toString("base64url"));
    expect(encoded).not.toMatch(/[+/=]/);

    expect([...Polyfill.from(encoded, "base64url")]).toEqual([...bytes]);
    expect(Polyfill.byteLength(encoded, "base64url")).toBe(bytes.length);
    expect(Polyfill.isEncoding("base64url")).toBe(true);
    expect(Polyfill.from(bytes).toString("hex")).toBe("fbffbf0001023e3f");
  });
});
