// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson } from "@/lib/crypto";
import {
  newShareSecret,
  parseShareFragment,
  pieceCount,
  SHARE_PIECE_SIZE,
  shareContentKey,
  shareUrl,
} from "./link";

describe("share links", () => {
  it("round-trips the fragment", () => {
    const secret = newShareSecret();
    const url = shareUrl("https://shinduk.example.com/", secret);
    expect(url).toMatch(/^https:\/\/shinduk\.example\.com\/s\/#[\w-]{22}\.[\w-]{43}$/);
    const parsed = parseShareFragment(new URL(url).hash);
    expect(parsed?.id).toBe(secret.id);
    expect(parsed?.key).toEqual(secret.key);
    expect(parseShareFragment("#nope")).toBeNull();
  });

  it("needs the right password when one is set", async () => {
    const secret = newShareSecret();
    const box = await encryptJson({ name: "a.pdf" }, await shareContentKey(secret, "pass"));
    expect(await decryptJson(box, await shareContentKey(secret, "pass"))).toEqual({ name: "a.pdf" });
    await expect(decryptJson(box, await shareContentKey(secret))).rejects.toThrow();
    await expect(decryptJson(box, await shareContentKey(secret, "Pass"))).rejects.toThrow();
  });

  it("counts relay pieces", () => {
    expect(pieceCount(10)).toBe(1);
    expect(pieceCount(SHARE_PIECE_SIZE)).toBe(1);
    expect(pieceCount(SHARE_PIECE_SIZE + 1)).toBe(2);
  });
});
