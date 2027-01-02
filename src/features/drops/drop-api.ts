import { publicEnv } from "@/config/env";
import { readThumbLines, thumbLoader, type ThumbLoader } from "./thumb-loader";

/** Talking to the relay's /api/drops (relay/src/drops.ts). */

export type DropAuth = { owner: string } | { guest: string; pass?: string } | { view: string; pass?: string };

export interface RemotePiece {
  piece: string;
  offset: number;
  length: number;
}

export interface RemoteFile {
  id: string;
  guestId: string;
  meta: string;
  size: number;
  pieces: RemotePiece[];
  hasThumb: boolean;
  createdAt: number;
  trashedAt?: number;
  trashedBy?: "guest" | "owner";
}

export interface RemoteFolder {
  id: string;
  guestId: string;
  path: string;
  createdAt: number;
}

export interface RemoteGuest {
  id: string;
  label: string;
  expiresAt: number;
  quota: number;
  used: number;
  hasPassword: boolean;
  revokedAt?: number;
  createdAt: number;
}

export type GuestMe = { owner: false; welcome: string; expiresAt: number; quota: number; used: number };

export type ViewMe = {
  owner: false;
  view: true;
  bundle: string;
  expiresAt: number;
  /** Its guests can find their photos with a selfie. */
  faces?: boolean;
};

export class DropError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly retry?: number,
  ) {
    super(code);
  }
}

export const dropRelay = () => publicEnv.NEXT_PUBLIC_RELAY_URL?.replace(/\/$/, "") ?? null;

/** A header carries only plain letters, and loses spaces at its ends: any other password goes percent-encoded. */
export const passHeader = (pass: string) =>
  /^[!-~](?:[ -~]*[!-~])?$/.test(pass) && !pass.startsWith("utf8:")
    ? pass
    : `utf8:${encodeURIComponent(pass)}`;

function headersOf(auth: DropAuth | null): Record<string, string> {
  if (!auth) return {};
  if ("owner" in auth) return { "X-Owner-Secret": auth.owner };
  const pass: Record<string, string> = auth.pass ? { "X-Guest-Pass": passHeader(auth.pass) } : {};
  return "view" in auth ? { "X-View": auth.view, ...pass } : { "X-Guest": auth.guest, ...pass };
}

async function call<T>(path: string, auth: DropAuth | null, init: RequestInit = {}): Promise<T> {
  const base = dropRelay();
  if (!base) throw new DropError("no-relay", 0);
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      ...(typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
      ...headersOf(auth),
      ...init.headers,
    },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; retry?: number };
    throw new DropError(body.error ?? `relay-${String(res.status)}`, res.status, body.retry);
  }
  return (await res.json()) as T;
}

/** One for each folder and link: screens make a new api on every render, and their pictures must still go together. */
const loaders = new Map<string, ThumbLoader>();

function loaderOf(dropId: string, auth: DropAuth): ThumbLoader {
  const name = JSON.stringify([dropId, auth]);
  const known = loaders.get(name);
  if (known) return known;
  const made = thumbLoader(async (ids, onThumb) => {
    const base = dropRelay();
    if (!base) return;
    const res = await fetch(`${base}/api/drops/${dropId}/thumbs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headersOf(auth) },
      body: JSON.stringify({ ids }),
    });
    if (res.status >= 500) throw new DropError(`relay-${String(res.status)}`, res.status);
    if (res.ok && res.body) await readThumbLines(res.body, onThumb);
  });
  loaders.set(name, made);
  return made;
}

/** The calls about one shared folder, as its owner or one guest. */
export function dropApi(dropId: string, auth: DropAuth) {
  const at = `/api/drops/${dropId}`;
  const send = (path: string, method: string, body?: unknown) =>
    call<{ ok: boolean }>(`${at}${path}`, auth, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  /** A link's face index as the relay keeps it (encrypted); null when there is none. */
  const bytes = async (path: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    const base = dropRelay();
    if (!base) throw new DropError("no-relay", 0);
    const res = await fetch(`${base}${at}${path}`, { headers: headersOf(auth) });
    if (res.status === 404) return null;
    if (!res.ok) throw new DropError(`relay-${String(res.status)}`, res.status);
    return new Uint8Array(await res.arrayBuffer());
  };
  return {
    /** Which files a public link shows (none listed: all), for the owner. */
    viewFiles: (viewId: string) => call<{ files?: string[]; faces: boolean }>(`${at}/views/${viewId}`, auth),
    faces: (viewId: string) => bytes(`/views/${viewId}/faces`),
    /** The same, for whoever opened the link. */
    viewFaces: () => bytes("/faces"),
    putFaces: (viewId: string, sealed: Uint8Array<ArrayBuffer>) =>
      call<{ ok: boolean }>(`${at}/views/${viewId}/faces`, auth, {
        method: "PUT",
        body: sealed,
        headers: { "Content-Type": "application/octet-stream" },
      }),
    me: () => call<GuestMe | { owner: true; name: string; createdAt: number }>(`${at}/me`, auth),
    viewMe: () => call<ViewMe>(`${at}/me`, auth),
    addView: (view: {
      id: string;
      token: string;
      bundle: string;
      files?: string[];
      expiresAt: number;
      password?: string;
    }) => send("/views", "POST", view),
    changeView: (viewId: string, change: { revoke?: boolean; bundle?: string }) =>
      send(`/views/${viewId}`, "PATCH", change),
    files: () => call<{ files: RemoteFile[]; folders: RemoteFolder[] }>(`${at}/files`, auth),
    /** A small picture, encrypted. `ahead`: the files shown after it, whose pictures may come along. */
    thumb: (fileId: string, ahead?: readonly string[]) => loaderOf(dropId, auth).get(fileId, ahead),
    /** One piece, or a part of it. */
    piece: async (pieceId: string, range?: { offset: number; length: number }, signal?: AbortSignal) => {
      const base = dropRelay();
      if (!base) throw new DropError("no-relay", 0);
      const res = await fetch(`${base}${at}/pieces/${pieceId}`, {
        headers: {
          ...headersOf(auth),
          ...(range
            ? { Range: `bytes=${String(range.offset)}-${String(range.offset + range.length - 1)}` }
            : {}),
        },
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) throw new DropError(`relay-${String(res.status)}`, res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      // A server that ignores Range sends the whole piece.
      if (range && res.status === 200) return bytes.slice(range.offset, range.offset + range.length);
      return bytes;
    },
    putPiece: (blob: Blob, signal?: AbortSignal) =>
      call<{ piece: string; size: number }>(`${at}/pieces`, auth, {
        method: "POST",
        body: blob,
        headers: { "Content-Type": "application/octet-stream" },
        ...(signal ? { signal } : {}),
      }),
    /** Gives back a piece that no file took (an upload that was given up). */
    dropPiece: (pieceId: string) => send(`/pieces/${pieceId}`, "DELETE"),
    addFile: (file: { id: string; meta: string; size: number; pieces: RemotePiece[]; thumb?: string }) =>
      send("/files", "POST", file),
    deleteFile: (fileId: string, forever = false) =>
      send(`/files/${fileId}${forever ? "?forever=1" : ""}`, "DELETE"),
    restoreFile: (fileId: string) => send(`/files/${fileId}/restore`, "POST", {}),
    addFolder: (id: string, path: string) => send("/folders", "POST", { id, path }),
    deleteFolder: (id: string) => send(`/folders/${id}`, "DELETE"),
    guests: () => call<{ guests: RemoteGuest[] }>(`${at}/guests`, auth),
    addGuest: (guest: {
      id: string;
      token: string;
      label: string;
      welcome: string;
      expiresAt: number;
      quota: number;
      password?: string;
    }) => send("/guests", "POST", guest),
    changeGuest: (guestId: string, change: { revoke?: boolean; expiresAt?: number; quota?: number }) =>
      send(`/guests/${guestId}`, "PATCH", change),
    close: () => send("", "DELETE"),
    /** Its links work again. */
    reopen: () => send("/reopen", "POST", {}),
  };
}

export type DropApi = ReturnType<typeof dropApi>;

/** Registers a new shared folder (signed-in Shinduk users with an invite). */
export function createRemoteDrop(
  body: { id: string; chatId: number; ownerTgId: number; ownerSecret: string; name: string },
  invite: string,
) {
  return call<{ ok: boolean }>(`/api/drops/${body.id}`, null, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "X-Invite": invite },
  });
}
