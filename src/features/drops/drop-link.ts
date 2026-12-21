import {
  decryptJson,
  encryptJson,
  fromBase64Url,
  importRawKey,
  randomBytes,
  toBase64Url,
} from "@/lib/crypto";

/**
 * Guest upload links (docs/adr/0014): https://host/g/#<drop>.<guest>.<token>.<key>
 * The fragment never reaches a server. `token` lets the relay know the guest;
 * `key` encrypts everything the guest uploads, so only the guest and the
 * folder's owner can read it.
 */

export const GUEST_ROUTE = "/g";
/** Pieces sent through the bot: Telegram's Bot API downloads files of up to 20 MB. */
export const DROP_PIECE = 19 * 1024 * 1024;
/** The owner's own uploads go in as this guest. */
export const OWNER_GUEST = "owner";

export interface GuestLink {
  dropId: string;
  guestId: string;
  token: string;
  key: Uint8Array;
}

export const newId = () => toBase64Url(randomBytes(16));
export const newSecret = () => toBase64Url(randomBytes(24));
export const newKey = () => toBase64Url(randomBytes(32));

export function guestFragment(link: GuestLink): string {
  return `${link.dropId}.${link.guestId}.${link.token}.${toBase64Url(link.key)}`;
}

export function parseGuestFragment(fragment: string): GuestLink | null {
  const clean = fragment.replace(/^#/, "").trim();
  const m = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(
    clean,
  );
  if (!m?.[1] || !m[2] || !m[3] || !m[4]) return null;
  const key = fromBase64Url(m[4]);
  return key.byteLength === 32 ? { dropId: m[1], guestId: m[2], token: m[3], key } : null;
}

export function guestUrl(origin: string, link: GuestLink): string {
  return `${origin.replace(/\/$/, "")}${GUEST_ROUTE}/#${guestFragment(link)}`;
}

export const dropKey = (raw: string | Uint8Array) =>
  importRawKey(typeof raw === "string" ? fromBase64Url(raw) : raw);

/** What a file's encrypted record says about it. */
export interface DropMeta {
  /** Name */
  n: string;
  /** Folder path inside the shared folder, "" at the top. */
  p: string;
  /** Type */
  t: string;
  /** Size before encryption */
  s: number;
  /** Last changed */
  m: number;
}

export const sealMeta = (meta: DropMeta, key: CryptoKey) => encryptJson(meta, key);
export const openMeta = (text: string, key: CryptoKey) => decryptJson<DropMeta>(text, key);

/** What a guest is shown on opening the link. */
export interface Welcome {
  folder: string;
  owner: string;
}
