// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  decryptBytes,
  decryptJson,
  deriveKeyFromPassword,
  deriveKeyFromSecret,
  encryptBlob,
  encryptBytes,
  encryptedSize,
  encryptJson,
  fromBase64Url,
  fromRecoveryCode,
  generateKey,
  plainSizeOf,
  randomBytes,
  toBase64Url,
  toRecoveryCode,
  unwrapKey,
  wrapKey,
  exportRawKey,
  decryptStream,
} from "./crypto";

const sample = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 0xff);

describe("crypto", () => {
  it("round-trips bytes of many sizes", async () => {
    const key = await generateKey();
    for (const n of [0, 1, 1024 * 1024 - 1, 1024 * 1024, 1024 * 1024 + 1, 3 * 1024 * 1024 + 5]) {
      const plain = sample(n);
      const cipher = await encryptBytes(plain, key);
      expect(cipher.byteLength).toBe(encryptedSize(n));
      expect(plainSizeOf(cipher.byteLength, 1024 * 1024)).toBe(n);
      expect(await decryptBytes(cipher, key)).toEqual(plain);
    }
  });

  it("works with small chunks and odd stream boundaries", async () => {
    const key = await generateKey();
    const plain = sample(1000);
    const cipher = new Uint8Array(await new Response(encryptBlob(new Blob([plain]), key, 64)).arrayBuffer());
    // Feed the cipher text in uneven pieces.
    const pieces = [cipher.subarray(0, 5), cipher.subarray(5, 300), cipher.subarray(300)];
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of pieces) c.enqueue(p);
        c.close();
      },
    });
    const out = new Uint8Array(await new Response(source.pipeThrough(decryptStream(key))).arrayBuffer());
    expect(out).toEqual(plain);
  });

  it("rejects tampering and truncation", async () => {
    const key = await generateKey();
    const cipher = new Uint8Array(
      await new Response(encryptBlob(new Blob([sample(500)]), key, 100)).arrayBuffer(),
    );
    const flipped = cipher.slice();
    flipped[40] = (flipped[40] ?? 0) ^ 1;
    await expect(decryptBytes(flipped, key)).rejects.toThrow();
    const cut = cipher.slice(0, 17 + 2 * 116);
    await expect(decryptBytes(cut, key)).rejects.toThrow();
    await expect(decryptBytes(cipher, await generateKey())).rejects.toThrow();
  });

  it("wraps keys with a password and a recovery code", async () => {
    const vaultKey = await generateKey();
    const salt = randomBytes(16);
    const byPassword = await wrapKey(vaultKey, await deriveKeyFromPassword("correct horse", salt, 1000));
    const recovery = randomBytes(20);
    const code = toRecoveryCode(recovery);
    expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    const byRecovery = await wrapKey(vaultKey, await deriveKeyFromSecret(recovery, "vault-recovery"));

    const a = await unwrapKey(byPassword, await deriveKeyFromPassword("correct horse", salt, 1000));
    const b = await unwrapKey(
      byRecovery,
      await deriveKeyFromSecret(fromRecoveryCode(code.toLowerCase()), "vault-recovery"),
    );
    expect(await exportRawKey(a)).toEqual(await exportRawKey(vaultKey));
    expect(await exportRawKey(b)).toEqual(await exportRawKey(vaultKey));
    await expect(unwrapKey(byPassword, await deriveKeyFromPassword("wrong", salt, 1000))).rejects.toThrow();
  });

  it("encrypts JSON and encodes base64url", async () => {
    const key = await generateKey();
    const text = await encryptJson({ name: "ছবি.jpg", size: 12 }, key);
    expect(await decryptJson(text, key)).toEqual({ name: "ছবি.jpg", size: 12 });
    const data = randomBytes(33);
    expect(fromBase64Url(toBase64Url(data))).toEqual(data);
  });
});
