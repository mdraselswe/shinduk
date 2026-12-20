"use client";

import Dexie from "dexie";
import { features } from "@/config";
import { thumbnailBlob } from "@/features/files";
import { getMeta, libraryDb, META, setMeta, touches } from "@/features/library";
import type { FacesRequest, FacesResponse, FoundFace } from "./faces.worker";
import { MODELS_MISSING } from "./models";
import {
  applyPeopleMarks,
  GROUPING_VERSION,
  mayHaveFaces,
  peopleEnabled,
  photosToLookAt,
  regroupFaces,
  saveFaces,
  shareNamesOnce,
} from "./people-store";

/**
 * Looks through photo thumbnails for faces, newest photos first, a few at a
 * time and only while Shinduk is on screen and not uploading, so phones stay
 * cool and the app stays smooth. Runs in the leader tab.
 */

const BATCH = 8;
/** A rest between batches; longer on a phone. */
const PAUSE_MS = 400;
const PAUSE_PHONE_MS = 1500;
/** A thumbnail that takes longer than this (a stuck worker) is skipped for now. */
const PHOTO_LIMIT_MS = 60_000;
/** Open, the worker holds about 200 MB of graphics memory: it is closed when done, and after a pause this long. */
const WORKER_REST_MS = 60_000;
/** During a long look-through, newly added photos move to the front at most this often. */
const LIST_AGAIN_MS = 5 * 60_000;
/** Failures in a row before a long rest. */
const MAX_FAILURES = 3;

type Listener = () => void;
const listeners = new Set<Listener>();
let state: { running: boolean; error: string | null } = { running: false, error: null };

export const peopleIndexer = {
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  getSnapshot: () => state,
  serverSnapshot: () => state,
};

function set(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

let worker: Worker | null = null;
let usedAt = 0;
let nextId = 1;
const pending = new Map<number, { resolve: (faces: FoundFace[]) => void; reject: (error: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./faces.worker.ts", import.meta.url), {
    type: "module",
    name: "shinduk-faces",
  });
  w.addEventListener("message", (event: MessageEvent<FacesResponse>) => {
    const job = pending.get(event.data.id);
    if (!job) return;
    pending.delete(event.data.id);
    if (event.data.type === "result") job.resolve(event.data.faces);
    else job.reject(new Error(event.data.message));
  });
  w.addEventListener("error", () => stopWorker("worker-failed"));
  worker = w;
  return w;
}

function stopWorker(reason: string) {
  for (const job of pending.values()) job.reject(new Error(reason));
  pending.clear();
  worker?.terminate();
  worker = null;
}

function findFaces(image: Blob): Promise<FoundFace[]> {
  const w = getWorker();
  usedAt = Date.now();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stopWorker("timeout"), PHOTO_LIMIT_MS);
    pending.set(id, {
      resolve: (faces) => {
        clearTimeout(timer);
        resolve(faces);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    w.postMessage({ id, type: "faces", image } satisfies FacesRequest);
  });
}

/** Wait this long after the app opens before starting. */
const START_DELAY_MS = 15_000;
/** How long to wait for a thumbnail from Telegram. */
const THUMB_LIMIT_MS = 30_000;

function withLimit<T>(job: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([job, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const phone = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

/** May the look-through go on right now? */
function mayRun(busy: () => boolean): boolean {
  return (
    features.people &&
    peopleEnabled() &&
    typeof document !== "undefined" &&
    document.visibilityState === "visible" &&
    !busy()
  );
}

/**
 * Starts the look-through loop. `busy` says when to hold back (uploads
 * running). Returns a stop function.
 */
export function startPeopleIndexer(busy: () => boolean): () => void {
  let stopped = false;
  let failures = 0;
  // Photos that failed in this session wait until the next one, so one bad picture never blocks the rest.
  const skip = new Set<string>();

  // The list is made once and worked through. Reading the whole library again
  // is only worth it after something in it changed.
  let todo: string[] = [];
  let listedAt = 0;
  let changed = true;
  let newFiles = false;
  const onChange = (parts: Record<string, unknown>) => {
    if (touches(parts, ["files"])) newFiles = true;
    if (newFiles || touches(parts, ["faceScans"])) changed = true;
  };
  Dexie.on("storagemutated", onChange);
  const list = async (namesChanged: boolean) => {
    const stale = namesChanged || (newFiles && Date.now() - listedAt > LIST_AGAIN_MS);
    if (todo.length > 0 ? !stale : !changed) return;
    changed = false;
    newFiles = false;
    todo = (await photosToLookAt()).filter((id) => !skip.has(id));
    listedAt = Date.now();
  };

  const loop = async () => {
    // Let the app open and settle first: loading the face models is the heaviest moment.
    await sleep(START_DELAY_MS);
    // New grouping rules: put the faces already found in their groups again, once.
    if (
      peopleEnabled() &&
      ((await getMeta<number>(META.peopleGrouping).catch(() => null)) ?? 0) < GROUPING_VERSION
    ) {
      await regroupFaces().catch((error: unknown) => console.warn("People regroup failed:", error));
      await setMeta(META.peopleGrouping, GROUPING_VERSION).catch(() => undefined);
    }
    while (!stopped) {
      if (!mayRun(busy)) {
        set({ running: false });
        if (Date.now() - usedAt > WORKER_REST_MS) stopWorker("resting");
        await sleep(5000);
        continue;
      }
      // Names from other devices first, then new photos.
      await shareNamesOnce().catch(() => undefined);
      const named = await applyPeopleMarks().catch((error: unknown) => {
        console.warn("People's names:", error);
        return false;
      });
      await list(named).catch((error: unknown) => {
        changed = true;
        console.warn("People's photos:", error);
      });
      if (todo.length === 0) {
        set({ running: false });
        stopWorker("done");
        await sleep(30_000);
        continue;
      }
      set({ running: true, error: null });
      const photos = await libraryDb()
        .files.bulkGet(todo.slice(0, BATCH))
        .catch(() => []);
      for (const photo of photos) {
        if (stopped || !mayRun(busy)) break;
        todo.shift();
        // Moved to the trash or the vault since the list was made.
        if (!photo || !mayHaveFaces(photo)) continue;
        // No thumbnail yet (offline, Telegram slow): try this photo again next time.
        const image = await withLimit(thumbnailBlob(photo), THUMB_LIMIT_MS).catch(() => null);
        if (!image) {
          skip.add(photo.id);
          continue;
        }
        try {
          await saveFaces(photo.id, await findFaces(image));
          failures = 0;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          set({ error: message });
          if (message === MODELS_MISSING) {
            // Not this photo's fault, and every other one would fail too.
            todo.unshift(photo.id);
            failures = MAX_FAILURES;
          } else {
            failures += 1;
            skip.add(photo.id);
          }
          // The models can't load here (offline, old browser, no memory): try again much later.
          if (failures >= MAX_FAILURES) {
            set({ running: false });
            stopWorker("failed");
            await sleep(10 * 60_000);
            failures = 0;
            break;
          }
        }
      }
      await sleep(phone() ? PAUSE_PHONE_MS : PAUSE_MS);
    }
  };
  void loop();
  return () => {
    stopped = true;
    Dexie.on.storagemutated.unsubscribe(onChange);
    stopWorker("stopped");
    set({ running: false });
  };
}
