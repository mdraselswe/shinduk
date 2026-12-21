"use client";

import { useSyncExternalStore } from "react";
import { uploadEngine, type EngineSnapshot } from "./engine";

const SERVER: EngineSnapshot = {
  running: false,
  paused: false,
  active: [],
  speed: 0,
  lastError: null,
  sessionDone: 0,
  lastFinishedAt: null,
  stuck: false,
  holding: null,
  resumeAt: null,
};

export function useUploadEngine(): EngineSnapshot {
  return useSyncExternalStore(uploadEngine.subscribe, uploadEngine.getSnapshot, () => SERVER);
}
