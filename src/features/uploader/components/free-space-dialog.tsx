"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProgressBar } from "@/components/app/progress-ring";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes, type Source, sourceLabel } from "@/features/library";
import { useT } from "@/i18n/client";
import { androidShell } from "@/infrastructure/native";
import { deleteLocalFiles, findFreeable, type FreeableFile } from "../free-space";
import { ToggleRow } from "./toggle-row";

const AGES = [null, 3, 6, 12] as const;
const MONTH = 30 * 86_400_000;

/**
 * Lists backed-up files that are byte-for-byte in the library and offers to
 * delete them from the PC. Never runs without the typed confirmation word.
 */
export function FreeSpaceDialog({ source, onClose }: { source: Source | null; onClose: () => void }) {
  return (
    <Dialog open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {source ? <Body source={source} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ source, onClose }: { source: Source; onClose: () => void }) {
  const t = useT();
  const [age, setAge] = useState<(typeof AGES)[number]>(6);
  const [keep, setKeep] = useState({ favorites: true, albums: true });
  const [checked, setChecked] = useState<{ asked: string; files: FreeableFile[] | null } | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);

  const { favorites, albums } = keep;
  const asked = [age, favorites, albums].join();

  useEffect(() => {
    const task = new AbortController();
    const { signal } = task;
    findFreeable(
      source.id,
      {
        olderThan: age === null ? null : Date.now() - age * MONTH,
        keepFavorites: favorites,
        keepAlbums: albums,
      },
      { signal, onProgress: (done, total) => !signal.aborted && setProgress({ done, total }) },
    )
      .then((files) => !signal.aborted && setChecked({ asked, files }))
      .catch((error: unknown) => {
        if (signal.aborted) return;
        console.warn("Free up space:", error);
        setChecked({ asked, files: null });
      });
    return () => task.abort();
  }, [source.id, age, favorites, albums, asked]);

  const phone = androidShell() !== null;
  const answer = checked?.asked === asked ? checked : null;
  const result = answer?.files;
  const bytes = result?.reduce((n, f) => n + f.size, 0) ?? 0;
  const confirmWord = t("free.word");

  const remove = async () => {
    if (!result?.length) return;
    setBusy(true);
    try {
      const done = await deleteLocalFiles(source.id, result);
      toast.success(t("free.done", { count: done.count, size: formatBytes(done.bytes) }));
      onClose();
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      toast.error(why === "permission" ? t("free.refused") : t("common.error", { error: why }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(phone ? "free.titlePhone" : "free.title")}</DialogTitle>
        <DialogDescription>{sourceLabel(source, t)}</DialogDescription>
      </DialogHeader>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("free.olderThan")}</legend>
        <div className="flex flex-wrap gap-2">
          {AGES.map((a) => (
            <Chip key={String(a)} on={a === age} onClick={() => setAge(a)}>
              {a === null ? t("free.any") : t("free.months", { count: a })}
            </Chip>
          ))}
        </div>
      </fieldset>

      <div className="divide-y rounded-2xl bg-muted/60">
        <ToggleRow
          id="free-favorites"
          label={t("free.keepFavorites")}
          checked={favorites}
          onChange={(on) => setKeep({ ...keep, favorites: on })}
        />
        <ToggleRow
          id="free-albums"
          label={t("free.keepAlbums")}
          checked={albums}
          onChange={(on) => setKeep({ ...keep, albums: on })}
        />
      </div>

      {answer && !result ? (
        <p role="alert" className="text-sm">
          {t("free.noTelegram")}
        </p>
      ) : !result ? (
        <div role="status" className="grid gap-2">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {t("free.checking")}
          </p>
          <ProgressBar value={progress.total ? progress.done / progress.total : 0} />
        </div>
      ) : result.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("free.none")}</p>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm">
            {t("free.body", { count: result.length, size: formatBytes(bytes), name: sourceLabel(source, t) })}
          </p>
          <ul className="max-h-40 overflow-y-auto rounded-lg bg-muted p-3 font-mono text-xs">
            {result.slice(0, 200).map((f) => (
              <li key={f.path} className="flex justify-between gap-3 py-0.5">
                <span className="truncate">{f.path}</span>
                <span className="shrink-0 text-muted-foreground">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
          <p className="flex gap-2.5 rounded-lg bg-warning/15 p-3 text-sm text-pretty">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t(phone ? "free.warningPhone" : "free.warning")}
          </p>
          <div className="grid gap-2">
            <Label htmlFor="free-confirm">{t("free.confirmLabel", { word: confirmWord })}</Label>
            <Input
              id="free-confirm"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="destructive"
          disabled={busy || !result?.length || word.trim().toUpperCase() !== confirmWord.toUpperCase()}
          onClick={() => void remove()}
        >
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t(phone ? "free.deletePhone" : "free.delete", { count: result?.length ?? 0 })}
        </Button>
      </DialogFooter>
    </>
  );
}
