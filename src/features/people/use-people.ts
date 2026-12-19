"use client";

import { useSyncExternalStore } from "react";
import { features } from "@/config";
import { useLive } from "@/features/library";
import { peopleIndexer } from "./indexer";
import {
  listPeople,
  peopleEnabled,
  scanProgress,
  subscribePeoplePref,
  type PersonSummary,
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

export function usePeople(hidden = false): { data: PersonSummary[]; loading: boolean } {
  return useLive(`people-${String(hidden)}`, () => listPeople({ hidden }), [], TABLES);
}

/** People seen in one photo only (with a clear face). */
export function useSinglePeople(): { data: PersonSummary[]; loading: boolean } {
  return useLive("people-singles", () => listPeople({ singles: true }), [], TABLES);
}

export function useScanProgress() {
  return useLive(
    "people-progress",
    scanProgress,
    { done: 0, total: 0, faces: 0 },
    { tables: ["faceScans", "files"], throttleMs: 2000, keep: true },
  );
}
