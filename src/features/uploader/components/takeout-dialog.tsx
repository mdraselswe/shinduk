"use client";

import { FileArchive, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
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
import { formatBytes } from "@/features/library";
import { useT } from "@/i18n/client";
import { doneRestoring, pickFolderToFill } from "@/infrastructure/native";
import { ZipError } from "@/lib/zip";
import { uploadEngine } from "../engine";
import { addTakeoutSource, pickFolder, scanFolderSource, SETTLE_MS } from "../sources";
import { takeoutFolderIn, unzipTakeout, type UnzipProgress } from "../takeout-unzip";

const STEPS = ["takeout.step1", "takeout.step2", "takeout.step3"] as const;

type Stage =
  { kind: "start" } | { kind: "zips"; zips: File[] } | { kind: "unpacking"; progress: UnzipProgress };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How to bring Google Photos over: Google's own export as .zip files, which
 * Shinduk unpacks into a folder here and then uploads (or a folder unpacked before).
 */
export function TakeoutDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: "start" });
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) setStage({ kind: "start" });
    onOpenChange(next);
  };

  const importFolder = async (folder: FileSystemDirectoryHandle) => {
    const source = await addTakeoutSource(folder);
    const result = await scanFolderSource(source.id);
    setStage({ kind: "start" });
    onOpenChange(false);
    if (result.queued) {
      toast.success(t("takeout.queued", { count: result.queued }));
      uploadEngine.kick();
    } else toast(t("takeout.nothing"));
  };

  const report = (error: unknown) => {
    if (error instanceof DOMException && error.name === "AbortError") return void toast(t("takeout.stopped"));
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      return void toast.error(t("takeout.full"));
    if (error instanceof ZipError) return void toast.error(t("takeout.badZip"));
    toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
  };

  const chooseFolder = async () => {
    const handle = await pickFolder("downloads");
    if (!handle) return;
    setBusy(true);
    try {
      await importFolder(handle);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };

  const unpack = async (zips: File[]) => {
    const parent = await pickFolderToFill().catch((error: unknown) => {
      report(error);
      return null;
    });
    if (!parent) return;
    setBusy(true);
    const controller = new AbortController();
    stop.current = controller;
    try {
      const folder = await takeoutFolderIn(parent);
      const total = zips.reduce((sum, zip) => sum + zip.size, 0);
      setStage({ kind: "unpacking", progress: { done: 0, total, part: 1, parts: zips.length } });
      await unzipTakeout(
        zips,
        folder,
        (progress) => setStage({ kind: "unpacking", progress }),
        controller.signal,
      );
      // The scan leaves out files changed in the last few seconds, as if still being copied.
      await wait(SETTLE_MS + 500);
      await importFolder(folder);
    } catch (error) {
      report(error);
      setStage({ kind: "zips", zips });
    } finally {
      doneRestoring();
      stop.current = null;
      setBusy(false);
    }
  };

  const zipsChosen = (list: FileList | null) => {
    const zips = [...(list ?? [])].filter((f) => f.name.toLowerCase().endsWith(".zip"));
    if (input.current) input.current.value = "";
    if (zips.length) setStage({ kind: "zips", zips });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("takeout.title")}</DialogTitle>
          <DialogDescription>{t("takeout.body")}</DialogDescription>
        </DialogHeader>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          multiple
          hidden
          onChange={(e) => zipsChosen(e.currentTarget.files)}
        />
        {stage.kind === "start" ? (
          <>
            <ol className="grid list-decimal gap-2 ps-5 text-[0.9375rem] text-pretty md:text-sm">
              {STEPS.map((step) => (
                <li key={step}>{t(step)}</li>
              ))}
            </ol>
            <p className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
              {t("takeout.note")}
            </p>
          </>
        ) : stage.kind === "zips" ? (
          <div className="grid gap-3">
            <div className="flex items-center gap-3 rounded-(--card-radius) bg-muted/60 p-3">
              <FileArchive aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <p className="min-w-0 text-[0.9375rem] md:text-sm">
                {t("takeout.zipsChosen", { count: stage.zips.length })}
                <span className="text-muted-foreground nums">
                  {" · "}
                  {formatBytes(stage.zips.reduce((sum, zip) => sum + zip.size, 0))}
                </span>
              </p>
            </div>
            <p className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
              {t("takeout.space")}
            </p>
          </div>
        ) : (
          <UnpackProgress progress={stage.progress} />
        )}
        <DialogFooter>
          {stage.kind === "unpacking" ? (
            <Button variant="outline" onClick={() => stop.current?.abort()}>
              {t("takeout.stop")}
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                onClick={() => (stage.kind === "zips" ? setStage({ kind: "start" }) : void chooseFolder())}
                disabled={busy}
              >
                {t(stage.kind === "zips" ? "common.back" : "takeout.choose")}
              </Button>
              {stage.kind === "zips" ? (
                <Button onClick={() => void unpack(stage.zips)} disabled={busy} aria-busy={busy}>
                  {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                  {t("takeout.unpackHere")}
                </Button>
              ) : (
                <Button onClick={() => input.current?.click()} disabled={busy} aria-busy={busy}>
                  {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                  {t(busy ? "takeout.reading" : "takeout.chooseZips")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UnpackProgress({ progress }: { progress: UnzipProgress }) {
  const t = useT();
  const share = progress.total ? Math.min(1, progress.done / progress.total) : 0;
  return (
    <div className="grid gap-2" aria-live="polite">
      <p className="text-[0.9375rem] md:text-sm">
        {t("takeout.unpacking", { part: progress.part, parts: progress.parts })}
      </p>
      <div
        role="progressbar"
        aria-label={t("takeout.unpackingLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-(--motion-fast) ease-out motion-reduce:transition-none"
          style={{ transform: `scaleX(${String(share)})` }}
        />
      </div>
      <p className="text-[0.8125rem] text-muted-foreground nums md:text-xs">
        {formatBytes(progress.done)} / {formatBytes(progress.total)}
      </p>
      <p className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{t("takeout.keepOpen")}</p>
    </div>
  );
}
