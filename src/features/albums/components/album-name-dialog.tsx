"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { ALBUM_NAME_MAX, albumNameProblem } from "../albums";

/** Names a new album or renames one. `onSave` may throw; its message is shown. */
export function AlbumNameDialog({
  open,
  onOpenChange,
  title,
  current = "",
  saveLabel,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  current?: string;
  saveLabel: string;
  onSave: (name: string) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState(current);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(current);
      setProblem(null);
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local = albumNameProblem(name);
    if (local) return setProblem(t(`albums.nameErr.${local}`));
    setBusy(true);
    try {
      await onSave(name);
      onOpenChange(false);
    } catch (error) {
      setProblem(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
          <div className="grid gap-1.5">
            <Input
              autoFocus
              value={name}
              maxLength={ALBUM_NAME_MAX}
              autoComplete="off"
              placeholder={t("albums.namePlaceholder")}
              aria-label={t("albums.nameLabel")}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? "album-name-problem" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(null);
              }}
              onFocus={(e) => e.currentTarget.select()}
            />
            {problem ? (
              <p id="album-name-problem" role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {saveLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
