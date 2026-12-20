"use client";

import { useEffect } from "react";
import { lostFiles, useLive } from "@/features/library";
import { HOLD_TEXT, resumeText, useUploadEngine, useUploadPrefs } from "@/features/uploader";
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
  });

  const { data: lost } = useLive("shell-lost", async () => (await lostFiles()).length, 0);

  const toSend = q.pending > q.blocked && !engine.paused;
  const uploading = toSend && !engine.holding;
  // The Android app goes on by itself once there is Wi-Fi or a charger, also with its window closed.
  const waits = toSend && (engine.holding === "wifi" || engine.holding === "charger");
  const text = loading
    ? ""
    : q.pending === 0
      ? q.failed > 0
        ? t("status.failed", { count: q.failed })
        : lost > 0
          ? t("check.lost", { count: lost })
          : t("status.ok")
      : engine.paused
        ? t("status.paused")
        : engine.holding === "telegram"
          ? t("dock.waitTelegram", { time: resumeText(engine.resumeAt, fmt) })
          : engine.holding
            ? t(HOLD_TEXT[engine.holding])
            : t("status.working", { count: q.pending });

  useEffect(() => {
    desktopShell()?.setStatus({ lang, uploading, text });
    void androidShell()?.call("status", { busy: uploading, waits, text, wifiOnly, chargingOnly });
  }, [lang, uploading, waits, text, wifiOnly, chargingOnly]);

  return null;
}
