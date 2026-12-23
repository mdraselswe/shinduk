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

/**
 * A folder path as the screens compare it: no leading, trailing or doubled "/".
 * Files sent before 2026-12-23 from inside a folder carry a trailing "/".
 */
export const cleanPath = (path: string) => path.split("/").filter(Boolean).join("/");
export const joinPath = (a: string, b: string) => cleanPath(`${a}/${b}`);

export const sealMeta = (meta: DropMeta, key: CryptoKey) =>
  encryptJson({ ...meta, p: cleanPath(meta.p) }, key);
export const openMeta = async (text: string, key: CryptoKey): Promise<DropMeta> => {
  const meta = await decryptJson<DropMeta>(text, key);
  return { ...meta, p: cleanPath(meta.p) };
};

/**
 * A public view-only link: https://host/g/#v.<drop>.<view>.<token>.<key>
 * `key` opens the view's record on the relay, which holds the keys of the
 * files it shows.
 */
export interface ViewLink {
  dropId: string;
  viewId: string;
  token: string;
  key: Uint8Array;
}

export function viewFragment(link: ViewLink): string {
  return `v.${link.dropId}.${link.viewId}.${link.token}.${toBase64Url(link.key)}`;
}

export function parseViewFragment(fragment: string): ViewLink | null {
  const clean = fragment.replace(/^#/, "").trim();
  if (!clean.startsWith("v.")) return null;
  const guest = parseGuestFragment(clean.slice(2));
  return guest ? { dropId: guest.dropId, viewId: guest.guestId, token: guest.token, key: guest.key } : null;
}

export function viewUrl(origin: string, link: ViewLink): string {
  return `${origin.replace(/\/$/, "")}${GUEST_ROUTE}/#${viewFragment(link)}`;
}

/** What a view link's record holds, encrypted with the link's key. */
export interface ViewBundle {
  folder: string;
  owner: string;
  /** The key of each sender's files, by guest id ("owner" for the owner's own). */
  keys: Record<string, string>;
}

/** What a guest is shown on opening the link. */
export interface Welcome {
  folder: string;
  owner: string;
}
