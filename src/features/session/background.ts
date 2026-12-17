"use client";

import { listenForRangeRequests } from "@/features/files";
import { backupIndex, getMeta, libraryDb, META } from "@/features/library";
import { folderPermission, scanFolderSource, uploadEngine, watchFolder } from "@/features/uploader";
import { vaultCipher } from "@/features/vault";

/**
 * Work the leader tab does while Shinduk is open: run the upload queue, keep
 * synced folders up to date, save the index to Telegram after changes, and
 * answer video range requests from the service worker.
 */

const BACKUP_DELAY = 60_000;
const RESCAN_EVERY = 15 * 60_000;

export function startBackground(): () => void {
  const stops: (() => void)[] = [];
  uploadEngine.setVaultProvider(vaultCipher);
  stops.push(listenForRangeRequests());

  const kick = () => {
    if (navigator.onLine) uploadEngine.kick();
  };
  kick();
  window.addEventListener("online", kick);
  stops.push(() => window.removeEventListener("online", kick));

  // New queue items (from any tab) start the engine.
  const onQueued = () => {
    setTimeout(kick, 200);
  };
  libraryDb().queue.hook("creating", onQueued);
  stops.push(() => libraryDb().queue.hook("creating").unsubscribe(onQueued));

  const backupTimer = setInterval(() => {
    void (async () => {
      const since = await getMeta<number | null>(META.dirtySince);
      const snapshot = uploadEngine.getSnapshot();
      if (!since || Date.now() - since < BACKUP_DELAY || snapshot.active.length > 0 || !navigator.onLine)
        return;
      await backupIndex().catch(() => undefined);
    })();
  }, 30_000);
  stops.push(() => clearInterval(backupTimer));

  const syncAll = async () => {
    const sources = await libraryDb().sources.where("kind").equals("folder").toArray();
    for (const source of sources) {
      if (!source.autoSync) continue;
      if ((await folderPermission(source.id)) !== "granted") continue;
      await scanFolderSource(source.id).catch(() => undefined);
    }
  };
  void syncAll();
  const syncTimer = setInterval(() => void syncAll(), RESCAN_EVERY);
  stops.push(() => clearInterval(syncTimer));

  // Live folder changes where the browser can watch them.
  void (async () => {
    const sources = await libraryDb().sources.where("kind").equals("folder").toArray();
    for (const source of sources) {
      if (!source.autoSync || (await folderPermission(source.id)) !== "granted") continue;
      const stop = await watchFolder(
        source.id,
        () => void scanFolderSource(source.id).catch(() => undefined),
      );
      if (stop) stops.push(stop);
    }
  })();

  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (uploadEngine.getSnapshot().active.length > 0) event.preventDefault();
  };
  window.addEventListener("beforeunload", beforeUnload);
  stops.push(() => window.removeEventListener("beforeunload", beforeUnload));

  return () => {
    for (const stop of stops) stop();
  };
}
