"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import {
  allowPhoneStorage,
  keepPhoneFolder,
  phoneFolders,
  phoneStorage,
  withoutNested,
  type PhoneFolder,
} from "@/infrastructure/native";
import { uploadEngine } from "../engine";
import { addFolderSource, scanFolderSource } from "../sources";

/** Ticked at first: what people mean by "my photos". */
const USUAL = new Set(["camera", "screenshots", "whatsapp", "telegram", "pictures", "movies"]);

/**
 * The whole phone in one go (Android app): "All files access" once, then a
 * list of the usual folders to tick. Only ticked folders are ever read.
 */
export function PhoneBackupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        {open ? <Body onClose={() => onOpenChange(false)} busy={busy} setBusy={setBusy} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  onClose,
  busy,
  setBusy,
}: {
  onClose: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const t = useT();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [folders, setFolders] = useState<PhoneFolder[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const showFolders = (found: PhoneFolder[]) => {
    setFolders(found);
    setTicked(new Set(found.filter((f) => USUAL.has(f.key)).map((f) => f.key)));
  };
  const load = async () => showFolders(await phoneFolders());
  const opened = useEffectEvent((allowed: boolean, found: PhoneFolder[]) => {
    setAllowed(allowed);
    if (allowed) showFolders(found);
  });
  useEffect(() => {
    let live = true;
    void phoneStorage()
      .then(async (state) => ({
        allowed: state?.allowed ?? false,
        found: state?.allowed ? await phoneFolders() : [],
      }))
      .then(({ allowed, found }) => live && opened(allowed, found));
    return () => {
      live = false;
    };
  }, []);

  const allow = async () => {
    setBusy(true);
    try {
      const yes = await allowPhoneStorage();
      setAllowed(yes);
      if (yes) await load();
      else toast(t("phone.notAllowed"));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    if (!folders) return;
    setBusy(true);
    try {
      let queued = 0;
      for (const folder of withoutNested(folders.filter((f) => ticked.has(f.key)))) {
        const handle = await keepPhoneFolder(folder);
        const source = await addFolderSource(handle, {
          autoSync: true,
          label: t(`phone.folder.${folder.key}` as MessageKey),
        });
        queued += (await scanFolderSource(source.id)).queued;
      }
      onClose();
      if (queued) {
        toast.success(t("upload.queued", { count: queued }));
        uploadEngine.kick();
      } else toast(t("upload.nothingNew"));
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key: string, on: boolean) =>
    setTicked((before) => {
      const after = new Set(before);
      if (on) after.add(key);
      else after.delete(key);
      return after;
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("phone.title")}</DialogTitle>
        <DialogDescription>{t(allowed ? "phone.pick" : "phone.body")}</DialogDescription>
      </DialogHeader>
      {allowed === false ? (
        <div className="grid gap-3 rounded-2xl bg-muted/60 p-4 text-[0.9375rem] text-pretty md:text-sm">
          <p className="flex gap-2.5">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-primary" />
            {t("phone.why")}
          </p>
        </div>
      ) : null}
      {allowed && folders ? (
        folders.length ? (
          <ul className="grid gap-1">
            {folders.map((folder) => (
              <li key={folder.key}>
                <label className="flex min-h-12 items-center gap-3 rounded-xl px-2 hover:bg-muted/60">
                  <Checkbox
                    checked={ticked.has(folder.key)}
                    onCheckedChange={(on) => toggle(folder.key, Boolean(on))}
                  />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-[0.9375rem] font-medium md:text-sm">
                      {t(`phone.folder.${folder.key}` as MessageKey)}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {folder.doc.replace(/^\/storage\/emulated\/0\//, "")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("phone.none")}</p>
        )
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={() => onClose()} disabled={busy}>
          {t("common.cancel")}
        </Button>
        {allowed ? (
          <Button onClick={() => void start()} disabled={busy || ticked.size === 0} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("phone.start", { count: ticked.size })}
          </Button>
        ) : (
          <Button onClick={() => void allow()} disabled={busy || allowed === null} aria-busy={busy}>
            {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("phone.allow")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
