"use client";

import { useEffect, useSyncExternalStore } from "react";
import { restoreTask } from "@/features/files";
import { lostFiles, useLive } from "@/features/library";
import { HOLD_TEXT, resumeText, useUploadEngine, useUploadPrefs, waitReason } from "@/features/uploader";
import { useFormatter, useLocale, useT } from "@/i18n/client";
import { androidShell, desktopShell } from "@/infrastructure/native";
import { NO_UPLOADS, summariseQueue } from "./queue-summary";

/** In the installed apps: tells the tray or notification how the backup is doing. Shows nothing itself. */
export function ShellStatus() {
  const t = useT();
  const fmt = useFormatter();
  const lang = useLocale();
  const engine = useUploadEngine();
  const { wifiOnly, chargingOnly } = useUploadPrefs();
  const { data: q, loading } = useLive("shell-queue", summariseQueue, NO_UPLOADS, {
    tables: ["queue"],
    throttleMs: 2000,
    // The tray and the phone's notification are seen while the window is not.
    whileHidden: true,
  });

  const { data: lost } = useLive("shell-lost", async () => (await lostFiles()).length, 0, {
    whileHidden: true,
  });

  const toSend = q.pending > q.blocked && !engine.paused;
  const uploading = toSend && !engine.holding;
  // The Android app goes on by itself once there is Wi-Fi or a charger, also with its window closed.
  const waits = toSend && (engine.holding === "wifi" || engine.holding === "charger");
  // Putting a folder back is work too: the tray app keeps the computer awake, the phone its notification.
  const restoring = useSyncExternalStore(
    restoreTask.subscribe,
    restoreTask.getSnapshot,
    restoreTask.serverSnapshot,
  );
  const reason = waitReason(engine);
  const text = restoring
    ? t("status.restoring")
    : loading
      ? ""
      : q.pending === 0
        ? q.failed > 0
          ? t("status.failed", { count: q.failed })
          : lost > 0
            ? t("check.lost", { count: lost })
            : t("status.ok")
        : engine.paused
          ? t("status.paused")
          : reason === "telegram"
            ? t("dock.waitTelegram", { time: resumeText(engine.resumeAt, fmt) })
            : reason
              ? t(HOLD_TEXT[reason])
              : t("status.working", { count: q.pending });

  useEffect(() => {
    const busy = uploading || restoring;
    desktopShell()?.setStatus({ lang, uploading: busy, text });
    void androidShell()?.call("status", { busy, waits, text, wifiOnly, chargingOnly });
  }, [lang, uploading, restoring, waits, text, wifiOnly, chargingOnly]);

  return null;
}
