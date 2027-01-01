import { MODELS_MISSING } from "@/lib/faces/models";
import { indexBytes, MAX_INDEX_BYTES, type FaceIndex } from "./face-index";

/** A photo to look at. `load` gives null when it can't be had now (no connection). */
export interface FacePhoto {
  id: string;
  load: (signal: AbortSignal) => Promise<Blob | null>;
}

export interface BuildProgress {
  done: number;
  total: number;
}

export interface BuildResult {
  /** Photos that could not be had now; they are looked at another time. */
  missed: number;
  /** The index is full: the rest of the photos are not in it. */
  full: boolean;
}

/** Saved this often at least, so closing the page does not lose the work. */
const SAVE_EVERY = 25;

/**
 * Brings a link's face index up to date: photos no longer shown leave it, new
 * ones are looked at. Saves along the way and at the end, and only when it
 * changed.
 */
export async function buildIndex({
  photos,
  have,
  find,
  save,
  onProgress,
  signal,
}: {
  photos: readonly FacePhoto[];
  /** The index as it is now; null when there is none. */
  have: FaceIndex | null;
  find: (photo: Blob) => Promise<Float32Array[]>;
  save: (index: FaceIndex) => Promise<void>;
  onProgress: (progress: BuildProgress) => void;
  signal: AbortSignal;
}): Promise<BuildResult> {
  const shown = new Set(photos.map((p) => p.id));
  const index: FaceIndex = new Map([...(have ?? [])].filter(([id]) => shown.has(id)));
  const todo = photos.filter((p) => !index.has(p.id));
  // Nothing saved yet, or photos left: both need a save.
  let unsaved = have === null || index.size !== have.size ? 1 : 0;
  let faces = [...index.values()].reduce((n, f) => n + f.length, 0);
  const every = Math.max(SAVE_EVERY, Math.ceil(todo.length / 10));
  let done = index.size;
  let missed = 0;
  let full = false;
  onProgress({ done, total: photos.length });
  for (const photo of todo) {
    signal.throwIfAborted();
    const blob = await photo.load(signal).catch(() => null);
    signal.throwIfAborted();
    if (!blob) missed += 1;
    else {
      const found = await find(blob).catch((error: unknown) => {
        // The models didn't load: no photo can be looked at.
        if (error instanceof Error && error.message === MODELS_MISSING) throw error;
        // A picture that can't be read stays unread: noted, so it is not tried for ever.
        return [];
      });
      signal.throwIfAborted();
      if (indexBytes(index.size + 1, faces + found.length) > MAX_INDEX_BYTES) {
        full = true;
        break;
      }
      index.set(photo.id, found);
      faces += found.length;
      unsaved += 1;
    }
    done += 1;
    onProgress({ done, total: photos.length });
    if (unsaved >= every) {
      await save(index);
      unsaved = 0;
    }
  }
  if (unsaved > 0) await save(index);
  return { missed, full };
}
