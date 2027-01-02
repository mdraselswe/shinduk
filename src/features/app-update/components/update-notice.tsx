"use client";

import { Check, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { features, site } from "@/config";
import { deviceOs, type DeviceOs } from "@/features/uploader";
import { useT } from "@/i18n/client";
import { androidShell, desktopShell } from "@/infrastructure/native";
import { readStorage, STORAGE_KEYS, writeStorage } from "@/lib/storage";
import { desktopVersion, isOlder, isSnoozed, NEWS, STEPS, updateUrl, type Snooze } from "../update";

const DAY = 86_400_000;
/** The screen comes first; another question on it is answered first too. */
const LOOK_AFTER = 1500;
const LOOK_AGAIN = 5000;

interface Update {
  os: DeviceOs;
  /** The newest version, as it is snoozed. */
  version: string;
}

/** The newer version of the app this page runs in, if there is one. */
async function findUpdate(): Promise<Update | null> {
  const android = androidShell();
  if (android) {
    const { version } = await android.call("hello");
    const newest = site.apps.androidVersion;
    return version < newest ? { os: "android", version: String(newest) } : null;
  }
  if (!desktopShell()) return null;
  const os = deviceOs(navigator.userAgent);
  const version = desktopVersion(navigator.userAgent);
  const newest = site.apps.desktopVersion;
  return os && version && isOlder(version, newest) ? { os, version: newest } : null;
}

/**
 * Tells people with an older installed app that there is a new one, whatever
 * screen they open, and takes them to the file for their device. The app is in
 * no store that would do it (docs/apps.md). A browser always has the newest.
 */
export function UpdateNotice() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!features.updateNotice.enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const showWhenFree = (found: Update) => {
      if (!current) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        timer = setTimeout(() => showWhenFree(found), LOOK_AGAIN);
        return;
      }
      setUpdate(found);
      setOpen(true);
    };
    timer = setTimeout(() => {
      findUpdate()
        .then((found) => {
          if (!found) return;
          const snooze = readStorage<Snooze | null>(STORAGE_KEYS.updateLater, null);
          if (!isSnoozed(snooze, found.version, Date.now())) showWhenFree(found);
        })
        .catch((error: unknown) => console.warn("Could not look for a new version:", error));
    }, LOOK_AFTER);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, []);

  const later = () => {
    setOpen(false);
    if (update)
      writeStorage(STORAGE_KEYS.updateLater, {
        version: update.version,
        until: Date.now() + features.updateNotice.snoozeDays * DAY,
      } satisfies Snooze);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : later())}>
      <DialogContent>{update ? <Body os={update.os} onClose={later} /> : null}</DialogContent>
    </Dialog>
  );
}

function Body({ os, onClose }: { os: DeviceOs; onClose: () => void }) {
  const t = useT();
  const [started, setStarted] = useState(false);
  const news = NEWS[os === "android" ? "android" : "desktop"];
  const get = () => {
    setStarted(true);
    // The installed apps open this outside, in the browser, which downloads the file.
    window.location.assign(updateUrl(os));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(started ? "update.nextTitle" : "deviceApp.update")}</DialogTitle>
        <DialogDescription>
          {t(started ? (os === "linux" ? "update.nextSubLinux" : "update.nextSub") : "update.sub")}
        </DialogDescription>
      </DialogHeader>
      {started ? (
        <ol className="grid gap-3">
          {STEPS[os].map((step, i) => (
            <li key={step} className="flex gap-3 text-[0.9375rem] text-pretty md:text-sm">
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-full bg-tint text-xs font-semibold"
              >
                {i + 1}
              </span>
              <span className="pt-0.5">{t(step)}</span>
            </li>
          ))}
        </ol>
      ) : news.length ? (
        <div className="grid gap-2.5">
          <p className="text-sm font-medium">{t("update.news")}</p>
          <ul className="grid gap-2">
            {news.map((line) => (
              <li key={line} className="flex gap-2.5 text-[0.9375rem] text-pretty md:text-sm">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>{t(line)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <DialogFooter>
        {started ? (
          <>
            <Button variant="outline" onClick={get}>
              {t("update.again")}
            </Button>
            <Button onClick={onClose}>{t("common.close")}</Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("update.later")}
            </Button>
            <Button onClick={get}>
              <Download aria-hidden="true" />
              {t("update.get")}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}
