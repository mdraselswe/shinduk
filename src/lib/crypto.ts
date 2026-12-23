/**
 * Client-side encryption used by the vault and by share links. WebCrypto only
 * (no dependencies), so it runs in the browser, in workers and in Node tests.
 *
 * Stream format "SHK1" (chunked AES-256-GCM, random access friendly):
 *   header  = "SHK1" | version u8 (1) | chunkSize u32 BE | baseNonce 8 bytes   (17 bytes)
 *   chunk i = AES-GCM(key, iv = baseNonce | i u32 BE, aad = header | final u8)(plain_i) (plain_i + 16 bytes)
 * The final flag in the AAD stops an attacker from cutting chunks off the end.
 */

const MAGIC = [0x53, 0x48, 0x4b, 0x31]; // "SHK1"
const VERSION = 1;
export const HEADER_SIZE = 17;
export const TAG_SIZE = 16;
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;

const subtle = (): SubtleCrypto => globalThis.crypto.subtle;

/** Copies into a fresh ArrayBuffer-backed view, which WebCrypto's types require. */
function bytes(view: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(view.byteLength);
  out.set(view);
  return out;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

// ── keys ─────────────────────────────────────────────────────────────────────

export async function generateKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function importRawKey(raw: Uint8Array, extractable = false): Promise<CryptoKey> {
  return subtle().importKey("raw", bytes(raw), { name: "AES-GCM" }, extractable, ["encrypt", "decrypt"]);
}

export async function exportRawKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().exportKey("raw", key));
}

/** Slow, salted key from a password (PBKDF2-SHA256; OWASP recommends ≥ 600 000 iterations). */
export async function deriveKeyFromPassword(
  password: string,
  salt: Uint8Array,
  iterations = 600_000,
): Promise<CryptoKey> {
  const base = await subtle().importKey(
    "raw",
    new TextEncoder().encode(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Fast key from high-entropy material (recovery keys, share-link keys). */
export async function deriveKeyFromSecret(
  secret: Uint8Array,
  info: string,
  salt?: Uint8Array,
): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", bytes(secret), "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: bytes(salt ?? new Uint8Array(0)),
      info: new TextEncoder().encode(info),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export interface WrappedKey {
  /** base64url */
  iv: string;
  /** base64url */
  data: string;
}

/** Encrypts a raw key with another key (used to store the vault key under a password and a recovery key). */
export async function wrapKey(key: CryptoKey, wrappingKey: CryptoKey): Promise<WrappedKey> {
  const iv = randomBytes(12);
  const raw = await exportRawKey(key);
  const data = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, wrappingKey, raw));
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}

export async function unwrapKey(wrapped: WrappedKey, wrappingKey: CryptoKey): Promise<CryptoKey> {
  const raw = await subtle().decrypt(
    { name: "AES-GCM", iv: fromBase64Url(wrapped.iv) },
    wrappingKey,
    fromBase64Url(wrapped.data),
  );
  return importRawKey(new Uint8Array(raw), true);
}

// ── stream format ────────────────────────────────────────────────────────────

export function encryptedSize(plainSize: number, chunkSize = DEFAULT_CHUNK_SIZE): number {
  const chunks = Math.max(1, Math.ceil(plainSize / chunkSize));
  return HEADER_SIZE + plainSize + chunks * TAG_SIZE;
}

export function plainSizeOf(encrypted: number, chunkSize: number): number {
  const body = encrypted - HEADER_SIZE;
  const full = Math.floor(body / (chunkSize + TAG_SIZE));
  const rest = body - full * (chunkSize + TAG_SIZE);
  return full * chunkSize + Math.max(0, rest - TAG_SIZE);
}

export interface StreamHeader {
  chunkSize: number;
  baseNonce: Uint8Array<ArrayBuffer>;
  raw: Uint8Array<ArrayBuffer>;
}

export function makeHeader(chunkSize = DEFAULT_CHUNK_SIZE, baseNonce = randomBytes(8)): StreamHeader {
  const raw = new Uint8Array(HEADER_SIZE);
  raw.set(MAGIC, 0);
  raw[4] = VERSION;
  new DataView(raw.buffer).setUint32(5, chunkSize);
  raw.set(baseNonce, 9);
  return { chunkSize, baseNonce: bytes(baseNonce), raw };
}

export function parseHeader(input: Uint8Array): StreamHeader {
  if (input.byteLength < HEADER_SIZE || MAGIC.some((b, i) => input[i] !== b)) {
    throw new Error("Not a Shinduk encrypted stream");
  }
  if (input[4] !== VERSION) throw new Error(`Unsupported encryption version ${String(input[4])}`);
  const raw = bytes(input.subarray(0, HEADER_SIZE));
  const chunkSize = new DataView(raw.buffer).getUint32(5);
  return { chunkSize, baseNonce: raw.slice(9, 17), raw };
}

function chunkIv(header: StreamHeader, index: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12);
  iv.set(header.baseNonce, 0);
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}

function chunkAad(header: StreamHeader, final: boolean): Uint8Array<ArrayBuffer> {
  const aad = new Uint8Array(HEADER_SIZE + 1);
  aad.set(header.raw, 0);
  aad[HEADER_SIZE] = final ? 1 : 0;
  return aad;
}

export async function encryptChunk(
  key: CryptoKey,
  header: StreamHeader,
  index: number,
  plain: Uint8Array,
  final: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  const out = await subtle().encrypt(
    { name: "AES-GCM", iv: chunkIv(header, index), additionalData: chunkAad(header, final) },
    key,
    bytes(plain),
  );
  return new Uint8Array(out);
}

export async function decryptChunk(
  key: CryptoKey,
  header: StreamHeader,
  index: number,
  cipher: Uint8Array,
  final: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  const out = await subtle().decrypt(
    { name: "AES-GCM", iv: chunkIv(header, index), additionalData: chunkAad(header, final) },
    key,
    bytes(cipher),
  );
  return new Uint8Array(out);
}

/**
 * Encrypts a Blob into a ReadableStream in the SHK1 format, reading one chunk at a time.
 * `baseNonce` only to make the very same stream again for the same, unchanged Blob
 * (an upload that carries on): never for other content.
 */
export function encryptBlob(
  blob: Blob,
  key: CryptoKey,
  chunkSize = DEFAULT_CHUNK_SIZE,
  baseNonce = randomBytes(8),
): ReadableStream<Uint8Array> {
  const header = makeHeader(chunkSize, baseNonce);
  const count = Math.max(1, Math.ceil(blob.size / chunkSize));
  let index = -1;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index === -1) {
        controller.enqueue(header.raw);
        index = 0;
        return;
      }
      if (index >= count) {
        controller.close();
        return;
      }
      const start = index * chunkSize;
      const plain = new Uint8Array(
        await blob.slice(start, Math.min(start + chunkSize, blob.size)).arrayBuffer(),
      );
      controller.enqueue(await encryptChunk(key, header, index, plain, index === count - 1));
      index += 1;
    },
  });
}

/** Turns an SHK1 byte stream back into plaintext, chunk by chunk. Throws if anything was changed or cut. */
export function decryptStream(key: CryptoKey): TransformStream<Uint8Array, Uint8Array> {
  let buffer = new Uint8Array(0);
  let header: StreamHeader | null = null;
  let index = 0;
  const append = (data: Uint8Array) => {
    const next = new Uint8Array(buffer.byteLength + data.byteLength);
    next.set(buffer, 0);
    next.set(data, buffer.byteLength);
    buffer = next;
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    async transform(data, controller) {
      append(data);
      if (!header) {
        if (buffer.byteLength < HEADER_SIZE) return;
        header = parseHeader(buffer);
        buffer = buffer.slice(HEADER_SIZE);
      }
      const sealed = header.chunkSize + TAG_SIZE;
      // Keep the last full chunk back: only at flush do we know whether it is the final one.
      while (buffer.byteLength > sealed) {
        controller.enqueue(await decryptChunk(key, header, index, buffer.subarray(0, sealed), false));
        buffer = buffer.slice(sealed);
        index += 1;
      }
    },
    async flush(controller) {
      if (!header) throw new Error("Encrypted stream is truncated");
      controller.enqueue(await decryptChunk(key, header, index, buffer, true));
    },
  });
}

export async function encryptBytes(plain: Uint8Array, key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(encryptBlob(new Blob([bytes(plain)]), key)).arrayBuffer());
}

export async function decryptBytes(cipher: Uint8Array, key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes(cipher)]).stream().pipeThrough(decryptStream(key));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encryptJson(value: unknown, key: CryptoKey): Promise<string> {
  return toBase64Url(await encryptBytes(new TextEncoder().encode(JSON.stringify(value)), key));
}

export async function decryptJson<T>(text: string, key: CryptoKey): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await decryptBytes(fromBase64Url(text), key))) as T;
}

// ── encodings ────────────────────────────────────────────────────────────────

export function toBase64Url(data: Uint8Array): string {
  let binary = "";
  for (const b of data) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Human-friendly base32 (no I, L, O, U), grouped in fours: "7K2M-QX9P-…". */
export function toRecoveryCode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of data) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD.charAt((value << (5 - bits)) & 31);
  return out.match(/.{1,4}/g)?.join("-") ?? out;
}

export function fromRecoveryCode(code: string): Uint8Array<ArrayBuffer> {
  const clean = code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replaceAll("O", "0")
    .replace(/[IL]/g, "1");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const v = CROCKFORD.indexOf(ch);
    if (v === -1) throw new Error("Invalid recovery code");
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}
