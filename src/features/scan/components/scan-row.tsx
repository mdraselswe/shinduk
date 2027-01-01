"use client";

import { ScanText } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PickRow } from "@/components/app/pick-row";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { features } from "@/config";
import { useT } from "@/i18n/client";
import { androidShell, canScan, scanPaper } from "@/infrastructure/native";
import { phonePlatform } from "@/lib/phone-platform";
import { readStorage, writeStorage } from "@/lib/storage";

/** `app`: our scanner. `share`, `ios`: how to do it with another one. */
type Way = "app" | "share" | "ios";

const TOLD_KEY = "shinduk.scan.told";
const STEPS = {
  ios: ["scan.ios1", "scan.ios2", "scan.ios3"],
  share: ["scan.share1", "scan.share2", "scan.share3"],
} as const;

async function wayHere(): Promise<Way | null> {
  if (!features.scan) return null;
  if (androidShell()) {
    const can = await canScan();
    return can === null ? null : can ? "app" : "share";
  }
  return phonePlatform() === "ios" ? "ios" : null;
}

/** "Scan paper" on the Backup screen; nothing on a computer. What was scanned is asked about in InboxHost. */
export function ScanRow() {
  const t = useT();
  const [way, setWay] = useState<Way | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void wayHere()
      .catch(() => null)
      .then((found) => live && setWay(found));
    return () => {
      live = false;
    };
  }, []);
  if (!way) return null;

  const scan = async () => {
    try {
      await scanPaper();
    } catch (error) {
      console.warn("The scanner did not open:", error);
      toast.error(t("scan.failed"), { duration: 10_000 });
    }
  };
  const start = () => {
    if (way === "app" && readStorage<string>(TOLD_KEY, "") === "yes") void scan();
    else setOpen(true);
  };
  const agree = () => {
    writeStorage(TOLD_KEY, "yes");
    setOpen(false);
    void scan();
  };

  return (
    <>
      <PickRow
        icon={ScanText}
        tone={5}
        title={t("scan.row")}
        sub={t(way === "app" ? "scan.rowSub" : "scan.rowSubGuide")}
        onClick={start}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("scan.row")}</DialogTitle>
            <DialogDescription>
              {t(way === "app" ? "scan.about" : way === "ios" ? "scan.iosBody" : "scan.shareBody")}
            </DialogDescription>
          </DialogHeader>
          {way === "app" ? (
            <p className="rounded-2xl bg-muted/60 p-4 text-[0.9375rem] text-pretty md:text-sm">
              {t("scan.google")}
            </p>
          ) : (
            <ol className="grid list-decimal gap-2 ps-5 text-[0.9375rem] text-pretty md:text-sm">
              {STEPS[way].map((step) => (
                <li key={step}>{t(step)}</li>
              ))}
            </ol>
          )}
          <DialogFooter>
            {way === "app" ? (
              <>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button onClick={agree}>{t("scan.open")}</Button>
              </>
            ) : (
              <Button onClick={() => setOpen(false)}>{t("common.close")}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
