"use client";

import { useLive, type FileEntry } from "@/features/library";
import { albumFiles, getAlbum, listAlbums, type AlbumSummary } from "./albums";

export interface Loaded<T> {
  data: T;
  failed: boolean;
}

async function safely<T>(run: () => Promise<T>, fallback: T): Promise<Loaded<T>> {
  try {
    return { data: await run(), failed: false };
  } catch (error) {
    console.error("Albums:", error);
    return { data: fallback, failed: true };
  }
}

const NO_ALBUMS: Loaded<AlbumSummary[]> = { data: [], failed: false };

/** Every album, live. */
export function useAlbums() {
  return useLive("albums", () => safely(listAlbums, []), NO_ALBUMS, { keep: true });
}

const NO_ALBUM = { data: { album: undefined, files: [] as FileEntry[] }, failed: false };

/** One album and the files it shows, live. */
export function useAlbum(id: string) {
  return useLive(
    `album:${id}`,
    () => safely(async () => ({ album: await getAlbum(id), files: await albumFiles(id) }), NO_ALBUM.data),
    NO_ALBUM,
    { keep: true },
  );
}
