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
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import { folderNameProblem } from "../rename-folder";

/** Asks for a new name for a folder or a file. */
export function RenameDialog({
  open,
  onOpenChange,
  kind,
  current,
  note = null,
  onRename,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: "folder" | "file";
  current: string;
  note?: string | null;
  onRename: (name: string) => Promise<void>;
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
  const file = kind === "file";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // A menu's sheet or another form around this one must not take it as theirs.
    e.stopPropagation();
    const clean = name.trim();
    if (clean === current) return onOpenChange(false);
    const local = folderNameProblem(clean);
    if (local) return setProblem(t(`files.renameErr.${local}`));
    setBusy(true);
    try {
      await onRename(clean);
      toast.success(t(file ? "files.renamedFile" : "files.renamed"));
      onOpenChange(false);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setProblem(
        code === "exists"
          ? t(file ? "files.renameErr.existsFile" : "files.renameErr.exists")
          : code === "empty" || code === "slash" || code === "long"
            ? t(`files.renameErr.${code}`)
            : t("common.error", { error: code }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(file ? "files.renameFile" : "files.rename")}</DialogTitle>
          {note ? <DialogDescription>{note}</DialogDescription> : null}
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
          <div className="grid gap-1.5">
            <Input
              autoFocus
              value={name}
              maxLength={120}
              aria-label={t(file ? "files.renameFileLabel" : "files.renameLabel")}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? "rename-problem" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(null);
              }}
              onFocus={(e) => {
                // A file keeps its ending: only the name before it is chosen.
                const dot = file ? current.lastIndexOf(".") : -1;
                e.currentTarget.setSelectionRange(0, dot > 0 ? dot : current.length);
              }}
            />
            {problem ? (
              <p id="rename-problem" role="alert" className="text-sm text-destructive">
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
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
