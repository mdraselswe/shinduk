"use client";

import { features } from "@/config";
import { startBackupCheck } from "@/features/backup-check";
import {
  dropOldVersions,
  listenForRangeRequests,
  setLightMaker,
  syncCaptions,
  tidyOpened,
} from "@/features/files";
import {
  backupIndex,
  getMeta,
  indexBackupDue,
  libraryDb,
  META,
  repairTopics,
  sendLights,
  setMeta,
  syncFromOtherDevices,
} from "@/features/library";
import { forgetGonePhotos, startPeopleIndexer } from "@/features/people";
import { cleanShareChat } from "@/features/share";
import {
  dropOldFinished,
  finishTakeouts,
  imageInfoOffThread,
  lightSize,
  onPausedElsewhere,
  startFolderSync,
  syncFoldersNow,
  uploadEngine,
} from "@/features/uploader";
import { finishMoves, vaultCipher } from "@/features/vault";
import { androidShell } from "@/infrastructure/native";
import { isLeader } from "./session-store";

/**
 * Work the leader tab does while Shinduk is open: keep synced folders up to
 * date, save the index to Telegram after changes, and answer video range
 * requests from the service worker. The upload queue runs from startQueueWatch.
 */

const OTHER_DEVICES_EVERY = 10 * 60_000;
const OTHER_DEVICES_MIN_GAP = 2 * 60_000;

/** Nothing is uploading any more, or the queue waits for something outside Shinduk. */
async function uploadsSettled(): Promise<void> {
  do {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const { running, holding, paused } = uploadEngine.getSnapshot();
    if (!running || holding || paused) return;
  } while (true);
}

/**
 * Runs in every tab: keeps the upload queue moving. The leader tab always may;
 * another tab only while it is on screen, so a leader frozen in the background
 * (phones freeze hidden tabs) never leaves files waiting.
 */
export function startQueueWatch(): () => void {
  const stops: (() => void)[] = [];
  uploadEngine.setVaultProvider(vaultCipher);
  // Signed in again after Telegram ended the session: the queue goes on, unless the person paused it.
  uploadEngine.followPause();
  const kick = () => {
    if (navigator.onLine && (isLeader() || document.visibilityState === "visible")) uploadEngine.kick();
  };
  kick();
  // Files waiting after a lost connection don't sit out their wait once it is back.
  const onOnline = () => {
    if (isLeader() || document.visibilityState === "visible") void uploadEngine.retryNow();
  };
  window.addEventListener("online", onOnline);
  stops.push(() => window.removeEventListener("online", onOnline));

  // A phone that slept or switched apps froze the page: carry on when it is back.
  const onVisible = () => {
    if (document.visibilityState === "visible") kick();
  };
  document.addEventListener("visibilitychange", onVisible);
  stops.push(() => document.removeEventListener("visibilitychange", onVisible));

  // Every tab answers for its own videos.
  stops.push(listenForRangeRequests());
  stops.push(onPausedElsewhere(() => uploadEngine.followPause()));

  // New queue items (from any tab) start the engine.
  const onQueued = () => {
    setTimeout(kick, 200);
  };
  libraryDb().queue.hook("creating", onQueued);
  stops.push(() => libraryDb().queue.hook("creating").unsubscribe(onQueued));

  // And now and then, in case a start was missed.
  const queueTimer = setInterval(() => {
    if (uploadEngine.getSnapshot().running) return;
    void libraryDb()
      .queue.where("state")
      .anyOf("queued", "reading", "uploading")
      .filter((q) => (q.retryAt ?? 0) <= Date.now())
      // One is enough to know, without counting the rest.
      .first()
      .then((waiting) => {
        if (waiting) kick();
      })
      .catch(() => undefined);
  }, 20_000);
  stops.push(() => clearInterval(queueTimer));

  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (uploadEngine.getSnapshot().active.length > 0) event.preventDefault();
  };
  window.addEventListener("beforeunload", beforeUnload);
  stops.push(() => window.removeEventListener("beforeunload", beforeUnload));

  return () => {
    for (const stop of stops) stop();
  };
}

export function startBackground(): () => void {
  const stops: (() => void)[] = [];

  let saving = false;
  const backupTimer = setInterval(() => {
    void (async () => {
      const since = await getMeta<number | null>(META.dirtySince);
      const uploading = uploadEngine.getSnapshot().active.length > 0;
      if (saving || !navigator.onLine || !indexBackupDue(since, uploading, Date.now())) return;
      saving = true;
      try {
        await backupIndex();
        if (await getMeta<number | null>(META.indexFailedSince)) await setMeta(META.indexFailedSince, null);
      } catch (error) {
        console.warn("The index was not saved:", error);
        // The status card says so when it goes on.
        if (!(await getMeta<number | null>(META.indexFailedSince)))
          await setMeta(META.indexFailedSince, Date.now());
        await repairTopics().catch(() => false);
      } finally {
        saving = false;
      }
    })();
  }, 30_000);
  stops.push(() => clearInterval(backupTimer));

  // Light copies of new photos: joined and sent now and then, while uploads may use this connection.
  let lights: Promise<unknown> | null = null;
  const lightsWait = () => {
    const { paused, holding } = uploadEngine.getSnapshot();
    return !navigator.onLine || paused || holding !== null;
  };
  const sendWaitingLights = (now = false): Promise<unknown> => {
    if (!features.media.lightCopy.enabled || lightsWait()) return Promise.resolve();
    lights ??= sendLights({ now, stop: lightsWait })
      .catch((error: unknown) => console.warn("Light copies:", error))
      .finally(() => (lights = null));
    return lights;
  };
  const lightTimer = setInterval(() => void sendWaitingLights(), 60_000);
  setLightMaker(async (entry, picture) => {
    const size = lightSize(entry.name, entry.size);
    return size ? (await imageInfoOffThread(picture, size)).light : undefined;
  });
  stops.push(() => {
    clearInterval(lightTimer);
    setLightMaker(null);
  });

  // Files backed up from the person's other devices: look on start, every few minutes, and on return.
  let lastLook = 0;
  const lookAround = () => {
    if (!navigator.onLine || Date.now() - lastLook < OTHER_DEVICES_MIN_GAP) return;
    lastLook = Date.now();
    void syncFromOtherDevices().catch((error: unknown) => console.warn("Other devices' backups:", error));
  };
  const firstLook = setTimeout(lookAround, 5_000);
  const lookTimer = setInterval(lookAround, OTHER_DEVICES_EVERY);
  const onVisible = () => {
    if (document.visibilityState === "visible") lookAround();
  };
  document.addEventListener("visibilitychange", onVisible);
  stops.push(() => {
    clearTimeout(firstLook);
    clearInterval(lookTimer);
    document.removeEventListener("visibilitychange", onVisible);
  });

  // Renamed folders: carry the new paths into Telegram's captions (now, then every few minutes).
  void syncCaptions();
  const captionTimer = setInterval(() => void syncCaptions(), 5 * 60_000);
  stops.push(() => clearInterval(captionTimer));

  // Earlier versions of files past a year, or past the tenth of a file: a while after start, then daily.
  const tidy = () => {
    void tidyOpened().catch((error: unknown) => console.warn("Opened photos:", error));
    void dropOldFinished().catch((error: unknown) => console.warn("Old upload rows:", error));
    void forgetGonePhotos().catch((error: unknown) => console.warn("Faces of deleted photos:", error));
    const { active } = uploadEngine.getSnapshot();
    if (navigator.onLine && active.length === 0) {
      void dropOldVersions().catch((error: unknown) => console.warn("Old versions:", error));
      // Encrypted pieces of share links that ended.
      void cleanShareChat().catch((error: unknown) => console.warn("Share pieces:", error));
    }
  };
  const tidyFirst = setTimeout(tidy, 3 * 60_000);
  const tidyTimer = setInterval(tidy, 24 * 60 * 60_000);
  stops.push(() => {
    clearTimeout(tidyFirst);
    clearInterval(tidyTimer);
  });

  // Google Photos imports: dates, stars and albums for the files uploaded by now.
  const takeout = () =>
    void finishTakeouts().catch((error: unknown) => console.warn("Google Photos:", error));
  const takeoutFirst = setTimeout(takeout, 20_000);
  const takeoutTimer = setInterval(takeout, 3 * 60_000);
  stops.push(() => {
    clearTimeout(takeoutFirst);
    clearInterval(takeoutTimer);
  });

  // Files moved into the vault: once the vault copy is up, the plain one goes.
  let moving: Promise<unknown> | null = null;
  let lastFinished = uploadEngine.getSnapshot().lastFinishedAt;
  const finishMoving = () => {
    moving ??= finishMoves()
      .then((moved) => (moved ? forgetGonePhotos() : undefined))
      .catch((error: unknown) => console.warn("Vault moves:", error))
      .finally(() => (moving = null));
  };
  const movesFirst = setTimeout(finishMoving, 15_000);
  stops.push(() => clearTimeout(movesFirst));
  stops.push(
    uploadEngine.subscribe(() => {
      const { lastFinishedAt } = uploadEngine.getSnapshot();
      if (lastFinishedAt === lastFinished) return;
      lastFinished = lastFinishedAt;
      finishMoving();
    }),
  );

  // People: look through photo thumbnails for faces while nothing is uploading.
  stops.push(startPeopleIndexer(() => uploadEngine.getSnapshot().active.length > 0));

  // Once a week: is everything still on Telegram? Not while files go up or Telegram asked for a pause.
  stops.push(
    startBackupCheck(() => {
      const { active, holding } = uploadEngine.getSnapshot();
      return active.length > 0 || holding !== null;
    }),
  );

  // Folders that keep in sync: changes on the disk go into the upload queue by themselves.
  stops.push(startFolderSync());

  // The Android app wakes this page without a window, and closes it soon after the answer.
  const phone = androidShell();
  if (phone) {
    const failed = (error: unknown) => console.warn("Phone folders:", error);
    let answering = false;
    const answer = async () => {
      // Asked again every few seconds until it is answered.
      if (answering) return;
      answering = true;
      try {
        await uploadEngine.retryNow();
        const unsettled = await syncFoldersNow();
        if (unsettled === null) return;
        await uploadsSettled();
        await sendWaitingLights(true);
        // The usual minute before saving the index would come after the page is gone.
        if (navigator.onLine && (await getMeta<number | null>(META.dirtySince)))
          await backupIndex().catch(failed);
        const queued = await libraryDb()
          .queue.where("state")
          .anyOf("queued", "reading", "uploading", "paused")
          .count();
        const unsaved = (await getMeta<number | null>(META.dirtySince)) ? 1 : 0;
        await phone.call("synced", { waiting: unsettled + queued + unsaved });
      } finally {
        answering = false;
      }
    };
    stops.push(
      phone.on("sync", () => void answer().catch(failed)),
      phone.on("changed", () => void syncFoldersNow().catch(failed)),
    );
  }

  return () => {
    for (const stop of stops) stop();
  };
}
