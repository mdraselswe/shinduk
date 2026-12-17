import { Buffer } from "buffer";

/**
 * The browser bundle gets Next's `buffer` polyfill (feross/buffer), which has no
 * "base64url" encoding. @fuman/utils (used by mtcute) prefers `Buffer` whenever
 * it exists and calls `toString("base64url")` for the QR login token, which then
 * throws "Unknown encoding: base64url". This adds the encoding to that polyfill.
 * A Buffer that already knows it (Node) is left alone.
 */

interface BufferLike {
  isEncoding(encoding: string): boolean;
  from(value: unknown, encodingOrOffset?: unknown, length?: unknown): unknown;
  byteLength(value: unknown, encoding?: unknown): number;
  prototype: { toString(encoding?: string, start?: number, end?: number): string };
}

const toStandard = (value: string) => value.replace(/-/g, "+").replace(/_/g, "/");
const toUrl = (value: string) => value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const isBase64Url = (encoding: unknown) =>
  typeof encoding === "string" && encoding.toLowerCase() === "base64url";

export function addBase64Url(B: BufferLike): void {
  if (B.isEncoding("base64url")) return;

  const isEncoding = B.isEncoding.bind(B);
  B.isEncoding = (encoding) => isBase64Url(encoding) || isEncoding(encoding);

  const from = B.from.bind(B);
  B.from = (value, encodingOrOffset, length) =>
    typeof value === "string" && isBase64Url(encodingOrOffset)
      ? from(toStandard(value), "base64")
      : from(value, encodingOrOffset, length);

  const byteLength = B.byteLength.bind(B);
  B.byteLength = (value, encoding) =>
    typeof value === "string" && isBase64Url(encoding)
      ? byteLength(toStandard(value), "base64")
      : byteLength(value, encoding);

  const toString = B.prototype.toString;
  B.prototype.toString = function (this: unknown, encoding, start, end) {
    return isBase64Url(encoding)
      ? toUrl(toString.call(this, "base64", start, end))
      : toString.call(this, encoding, start, end);
  };
}

addBase64Url(Buffer as unknown as BufferLike);
