"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { libraryDb } from "@/features/library";
import { signOut, UnsavedChangesError } from "@/features/session";
import { WAITING_STATES } from "@/features/uploader";
import { useT } from "@/i18n/client";

/** Asks before signing out, and says what stays on this device and what is not backed up yet. */
export function SignOutDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [erase, setErase] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [unsaved, setUnsaved] = useState(false);

  useEffect(() => {
    let live = true;
    void libraryDb()
      .queue.where("state")
      .anyOf([...WAITING_STATES])
      .count()
      .then((n) => live && setWaiting(n));
    return () => {
      live = false;
    };
  }, []);

  const leave = async () => {
    try {
      await signOut({ eraseLocal: erase, evenUnsaved: unsaved });
      onClose();
    } catch (error) {
      if (!(error instanceof UnsavedChangesError)) throw error;
      setUnsaved(true);
    }
  };

  return (
    <ConfirmDialog
      open
      // Closed by `leave`: after a failed save the question stays, with what would be lost.
      onOpenChange={(open, done) => !open && !done && onClose()}
      title={t("settings.signOutTitle")}
      body={t("settings.signOutBody")}
      confirmLabel={t(unsaved && erase ? "settings.signOutAnyway" : "app.signOut")}
      cancelLabel={t("common.cancel")}
      destructive={unsaved && erase}
      onConfirm={leave}
    >
      <div className="grid gap-3 text-sm">
        {waiting > 0 ? <p>{t("settings.signOutWaiting", { count: waiting })}</p> : null}
        <label className="flex items-start gap-2.5">
          <Checkbox
            checked={erase}
            onCheckedChange={(v) => {
              setErase(Boolean(v));
              setUnsaved(false);
            }}
            className="mt-0.5"
          />
          {t("settings.eraseLocal")}
        </label>
        {erase ? null : <p className="text-muted-foreground">{t("settings.signOutKeeps")}</p>}
        {unsaved && erase ? (
          <p role="alert" className="text-destructive">
            {t("settings.signOutUnsaved")}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
