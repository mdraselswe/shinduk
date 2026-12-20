"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/i18n/client";
import { uploadEngine } from "../engine";
import { addTakeoutSource, pickFolder, scanFolderSource } from "../sources";

const STEPS = ["takeout.step1", "takeout.step2", "takeout.step3"] as const;

/** How to bring Google Photos over: Google's own export, unpacked, then this folder. */
export function TakeoutDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    const handle = await pickFolder("downloads");
    if (!handle) return;
    setBusy(true);
    try {
      const source = await addTakeoutSource(handle);
      const result = await scanFolderSource(source.id);
      onOpenChange(false);
      if (result.queued) {
        toast.success(t("takeout.queued", { count: result.queued }));
        uploadEngine.kick();
      } else toast(t("takeout.nothing"));
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("takeout.title")}</DialogTitle>
          <DialogDescription>{t("takeout.body")}</DialogDescription>
        </DialogHeader>
        <ol className="grid list-decimal gap-2 ps-5 text-[0.9375rem] text-pretty md:text-sm">
          {STEPS.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
        <p className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{t("takeout.note")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void choose()} disabled={busy} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t(busy ? "takeout.reading" : "takeout.choose")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
