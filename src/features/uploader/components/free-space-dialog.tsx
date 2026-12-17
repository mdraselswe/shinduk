"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProgressBar } from "@/components/app/progress-ring";
import { Button } from "@/components/ui/button";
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
import { formatBytes, type Source } from "@/features/library";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { deleteLocalFiles, findFreeable, type FreeableFile } from "../free-space";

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
  const [checked, setChecked] = useState<{ age: number | null; files: FreeableFile[] } | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void findFreeable(
      source.id,
      age === null ? null : Date.now() - age * MONTH,
      (done, total) => live && setProgress({ done, total }),
    ).then((files) => live && setChecked({ age, files }));
    return () => {
      live = false;
    };
  }, [source.id, age]);

  const result = checked?.age === age ? checked.files : null;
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
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("free.title")}</DialogTitle>
        <DialogDescription>{source.label}</DialogDescription>
      </DialogHeader>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("free.olderThan")}</legend>
        <div className="flex flex-wrap gap-2">
          {AGES.map((a) => (
            <button
              key={String(a)}
              type="button"
              aria-pressed={a === age}
              onClick={() => setAge(a)}
              className={cn(
                "h-(--control-h-sm) rounded-(--control-radius) border px-3 text-sm",
                a === age ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-muted",
              )}
            >
              {a === null ? t("free.any") : t("free.months", { count: a })}
            </button>
          ))}
        </div>
      </fieldset>

      {!result ? (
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
            {t("free.body", { count: result.length, size: formatBytes(bytes), name: source.label })}
          </p>
          <ul className="max-h-40 overflow-y-auto rounded-lg border bg-muted/40 p-2 font-mono text-xs">
            {result.slice(0, 200).map((f) => (
              <li key={f.path} className="flex justify-between gap-3 py-0.5">
                <span className="truncate">{f.path}</span>
                <span className="shrink-0 text-muted-foreground">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
          <p className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            {t("free.warning")}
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
          {t("free.delete", { count: result?.length ?? 0 })}
        </Button>
      </DialogFooter>
    </>
  );
}
