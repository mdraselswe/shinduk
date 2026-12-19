"use client";

import { useEffect } from "react";
import { useLive } from "@/features/library";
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
  const { wifiOnly } = useUploadPrefs();
  const { data: q, loading } = useLive("shell-queue", summariseQueue, NO_UPLOADS, {
    tables: ["queue"],
    throttleMs: 2000,
  });

  const uploading = q.pending > q.blocked && !engine.paused && !engine.holding;
  const text = loading
    ? ""
    : q.pending === 0
      ? q.failed > 0
        ? t("status.failed", { count: q.failed })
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
    void androidShell()?.call("status", { busy: uploading, text, wifiOnly });
  }, [lang, uploading, text, wifiOnly]);

  return null;
}
