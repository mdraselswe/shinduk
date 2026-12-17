"use client";

import {
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  MoreVertical,
  RefreshCw,
  Smartphone,
  Trash2,
  Wand2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes, libraryDb, markDirty, type Source } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import { uploadEngine } from "../engine";
import { parseExcludeText } from "../exclude";
import { folderPermission, removeSource, scanFolderSource, type PermissionStatus } from "../sources";

export interface SourceStats {
  files: number;
  bytes: number;
}

export function SourceCard({
  source,
  stats,
  onFreeSpace,
}: {
  source: Source;
  stats: SourceStats;
  onFreeSpace: (s: Source) => void;
}) {
  const t = useT();
  const ago = useRelativeTime();
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [scanning, setScanning] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const folder = source.kind === "folder";

  useEffect(() => {
    if (!folder) return;
    let live = true;
    void folderPermission(source.id).then((p) => live && setPermission(p));
    return () => {
      live = false;
    };
  }, [folder, source.id]);

  const rescan = async () => {
    if ((await folderPermission(source.id, true)) !== "granted") {
      setPermission("prompt");
      return;
    }
    setPermission("granted");
    setScanning(0);
    try {
      const result = await scanFolderSource(source.id, { onProgress: (p) => setScanning(p.seen) });
      if (result.queued) {
        toast.success(t("upload.queued", { count: result.queued }));
        uploadEngine.kick();
      } else toast(t("upload.nothingNew"));
    } catch (error) {
      toast.error(t("common.error", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setScanning(null);
    }
  };

  const setAutoSync = async (autoSync: boolean) => {
    await libraryDb().sources.update(source.id, { autoSync });
    await markDirty();
  };

  const setMediaOnly = async (mediaOnly: boolean) => {
    await libraryDb().sources.update(source.id, { mediaOnly });
    await markDirty();
  };

  const Icon = source.kind === "device" ? Smartphone : folder ? HardDrive : FolderOpen;
  const needsPermission = folder && (permission === "prompt" || permission === "denied");

  return (
    <li className="grid gap-4 rounded-2xl border bg-card p-4 shadow-(--shadow-card)">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium">{source.label}</h3>
          <p className="text-sm text-muted-foreground">
            {t("upload.source.files", { count: stats.files, size: formatBytes(stats.bytes) })}
          </p>
          {folder ? (
            <p className="text-xs text-muted-foreground">
              {source.lastScanAt
                ? t("upload.source.lastScan", { when: ago(source.lastScanAt) })
                : t("upload.source.neverScanned")}
            </p>
          ) : null}
        </div>
        {folder ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={t("common.more")}>
                  <MoreVertical aria-hidden="true" />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => setEditing(true)}>
                <Wand2 aria-hidden="true" />
                {t("upload.source.excludes")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onFreeSpace(source)}>
                <HardDrive aria-hidden="true" />
                {t("upload.source.freeSpace")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}>
                <Trash2 aria-hidden="true" />
                {t("upload.source.remove")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {folder ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="grid gap-3">
            <div className="flex items-center gap-2.5">
              <Switch
                id={`sync-${source.id}`}
                checked={source.autoSync}
                onCheckedChange={(v) => void setAutoSync(Boolean(v))}
                aria-describedby={`sync-hint-${source.id}`}
              />
              <div>
                <Label htmlFor={`sync-${source.id}`}>{t("upload.source.autoSync")}</Label>
                <p id={`sync-hint-${source.id}`} className="text-xs text-muted-foreground">
                  {t("upload.source.autoSyncHint")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <Switch
                id={`media-${source.id}`}
                checked={Boolean(source.mediaOnly)}
                onCheckedChange={(v) => void setMediaOnly(Boolean(v))}
                aria-describedby={`media-hint-${source.id}`}
              />
              <div>
                <Label htmlFor={`media-${source.id}`}>{t("upload.source.mediaOnly")}</Label>
                <p id={`media-hint-${source.id}`} className="text-xs text-muted-foreground">
                  {t("upload.source.mediaOnlyHint")}
                </p>
              </div>
            </div>
          </div>
          {needsPermission ? (
            <Button size="sm" onClick={() => void rescan()} title={t("upload.source.permissionHint")}>
              <KeyRound aria-hidden="true" />
              {t("upload.source.permission")}
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => void rescan()} disabled={scanning !== null}>
              {scanning !== null ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <RefreshCw aria-hidden="true" />
              )}
              {scanning !== null
                ? t("upload.source.scanning", { count: scanning })
                : t("upload.source.rescan")}
            </Button>
          )}
        </div>
      ) : null}

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("upload.source.removeTitle", { name: source.label })}
        body={t("upload.source.removeBody")}
        confirmLabel={t("upload.source.remove")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={() => removeSource(source.id)}
      />
      <ExcludesDialog source={source} open={editing} onOpenChange={setEditing} />
    </li>
  );
}

function ExcludesDialog({
  source,
  open,
  onOpenChange,
}: {
  source: Source;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const [text, setText] = useState(source.excludes.join("\n"));
  const save = async () => {
    await libraryDb().sources.update(source.id, { excludes: parseExcludeText(text) });
    await markDirty();
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("upload.source.excludes")}</DialogTitle>
          <DialogDescription>{t("upload.source.excludesHint")}</DialogDescription>
        </DialogHeader>
        <Label htmlFor={`ex-${source.id}`} className="sr-only">
          {t("upload.source.excludes")}
        </Label>
        <Textarea
          id={`ex-${source.id}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          className="font-mono text-sm"
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => void save()}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
