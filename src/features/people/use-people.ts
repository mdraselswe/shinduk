"use client";

import { useSyncExternalStore } from "react";
import { features } from "@/config";
import { useLive } from "@/features/library";
import { peopleIndexer } from "./indexer";
import {
  peopleEnabled,
  peopleLists,
  scanProgress,
  subscribePeoplePref,
  type PeopleLists,
} from "./people-store";

/** Is People switched on (in config and by the person)? False in the server HTML. */
export function usePeopleOn(): boolean {
  const on = useSyncExternalStore(subscribePeoplePref, peopleEnabled, () => false);
  return features.people && on;
}

export function useIndexerState() {
  return useSyncExternalStore(
    peopleIndexer.subscribe,
    peopleIndexer.getSnapshot,
    peopleIndexer.serverSnapshot,
  );
}

const TABLES = { tables: ["people", "faces", "files"], throttleMs: 1500, keep: true } as const;

const NOBODY: PeopleLists = { main: [], singles: [], hidden: [] };

/** Everyone, in one read of the faces and photos: the main list, people seen once, and the hidden ones. */
export function usePeople(): { data: PeopleLists; loading: boolean } {
  return useLive("people", peopleLists, NOBODY, TABLES);
}

export function useScanProgress() {
  return useLive(
    "people-progress",
    scanProgress,
    { done: 0, total: 0, faces: 0 },
    { tables: ["faceScans", "files"], throttleMs: 2000, keep: true },
  );
}
