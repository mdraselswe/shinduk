"use client";

import { useState } from "react";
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
import { useT } from "@/i18n/client";
import { LOOSE_FILES, type FolderContents } from "../sources";

/**
 * After a folder with folders in it was chosen: which of them to back up. All
 * are ticked, so one press takes everything; a folder already backed up on its
 * own is shown as such and not taken twice.
 */
export function FolderDialog({
  contents,
  skipped,
  onClose,
  onConfirm,
}: {
  contents: FolderContents | null;
  /** What was left out the last time (Source.skipFolders). */
  skipped: readonly string[];
  onClose: () => void;
  /** Gets what to leave out from now on. */
  onConfirm: (skip: string[]) => void;
}) {
  return (
    <Dialog open={contents !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {contents ? (
          <Body contents={contents} skipped={skipped} onClose={onClose} onConfirm={onConfirm} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  contents,
  skipped,
  onClose,
  onConfirm,
}: {
  contents: FolderContents;
  skipped: readonly string[];
  onClose: () => void;
  onConfirm: (skip: string[]) => void;
}) {
  const t = useT();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set(skipped));
  const free = contents.folders.filter((name) => !contents.covered.includes(name));
  const choices = contents.loose ? [LOOSE_FILES, ...free] : free;
  const on = choices.filter((name) => !off.has(name)).length;

  const toggle = (names: readonly string[], take: boolean) => {
    const next = new Set(off);
    for (const name of names) {
      if (take) next.delete(name);
      else next.add(name);
    }
    setOff(next);
  };
  const row = "flex min-h-11 items-center gap-3 px-3 py-2 text-sm";

  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{t("folders.title", { name: contents.name })}</DialogTitle>
        <DialogDescription>{t("folders.body")}</DialogDescription>
      </DialogHeader>
      <div className="overflow-hidden rounded-2xl bg-muted/60">
        <label className={`${row} border-b font-semibold`}>
          <Checkbox
            checked={on === choices.length}
            indeterminate={on > 0 && on < choices.length}
            onCheckedChange={(value) => toggle(choices, Boolean(value))}
          />
          <span className="min-w-0 flex-1">{t("folders.all")}</span>
          <span className="font-normal text-muted-foreground nums">
            {t("folders.chosen", { count: on, total: choices.length })}
          </span>
        </label>
        <ul aria-label={t("folders.list")} className="max-h-[45dvh] divide-y overflow-y-auto">
          {choices.map((name) => (
            <li key={name}>
              <label className={row}>
                <Checkbox
                  checked={!off.has(name)}
                  onCheckedChange={(value) => toggle([name], Boolean(value))}
                />
                <span className="min-w-0 flex-1 break-words">
                  {name === LOOSE_FILES ? t("folders.loose") : name}
                </span>
              </label>
            </li>
          ))}
          {contents.covered.map((name) => (
            <li key={`covered:${name}`}>
              <label className={`${row} text-muted-foreground`}>
                <Checkbox checked disabled />
                <span className="min-w-0 flex-1 break-words">{name}</span>
                <span className="text-xs">{t("folders.already")}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button disabled={on === 0} onClick={() => onConfirm([...off])}>
          {t("folders.start")}
        </Button>
      </DialogFooter>
    </>
  );
}
