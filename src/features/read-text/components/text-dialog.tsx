"use client";

import { Copy, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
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
import { libraryDb, markDirty, type FileEntry } from "@/features/library";
import { useT } from "@/i18n/client";
import { readText } from "../reader";

/** The words in a file: kept from before, or read now from the picture. Found by search from then on. */
export function TextDialog({
  entry,
  load,
  onClose,
}: {
  entry: FileEntry | null;
  /** Brings the picture itself. */
  load: (entry: FileEntry) => Promise<Blob>;
  onClose: () => void;
}) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{entry ? <Body key={entry.id} entry={entry} load={load} /> : null}</DialogContent>
    </Dialog>
  );
}

function Body({ entry, load }: { entry: FileEntry; load: (entry: FileEntry) => Promise<Blob> }) {
  const t = useT();
  const [text, setText] = useState<string | null>(entry.text ?? null);
  const [failed, setFailed] = useState(false);

  const read = async (live: () => boolean) => {
    setFailed(false);
    setText(null);
    try {
      const found = await readText(await load(entry));
      await libraryDb().files.update(entry.id, { text: found, textAt: Date.now() });
      await markDirty();
      if (live()) setText(found);
    } catch (error) {
      console.warn("Could not read the text:", error);
      if (live()) setFailed(true);
    }
  };
  const begin = useEffectEvent((live: () => boolean) => {
    if (entry.text === undefined) void read(live);
  });
  useEffect(() => {
    let here = true;
    queueMicrotask(() => here && begin(() => here));
    return () => {
      here = false;
    };
  }, []);

  const copy = async () => {
    await navigator.clipboard.writeText(text ?? "");
    toast.success(t("text.copied"));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("text.title")}</DialogTitle>
        <DialogDescription>{t("text.body")}</DialogDescription>
      </DialogHeader>
      <div aria-live="polite">
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            {t("text.failed")}
          </p>
        ) : text === null ? (
          <p className="flex items-center gap-2.5 py-6 text-[0.9375rem] text-muted-foreground md:text-sm">
            <Loader2 aria-hidden="true" className="size-4.5 animate-spin" />
            {t("text.reading")}
          </p>
        ) : text ? (
          <p
            tabIndex={0}
            role="region"
            aria-label={t("text.title")}
            className="max-h-[50dvh] overflow-y-auto rounded-2xl bg-muted/60 p-4 text-[0.9375rem] leading-relaxed whitespace-pre-wrap outline-none select-text focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
          >
            {text}
          </p>
        ) : (
          <p className="py-4 text-[0.9375rem] text-muted-foreground md:text-sm">{t("text.none")}</p>
        )}
      </div>
      <DialogFooter>
        {failed ? (
          <Button onClick={() => void read(() => true)}>
            <RefreshCw aria-hidden="true" />
            {t("text.again")}
          </Button>
        ) : (
          <Button onClick={() => void copy()} disabled={!text}>
            <Copy aria-hidden="true" />
            {t("text.copy")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
