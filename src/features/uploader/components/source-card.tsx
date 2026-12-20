"use client";

import {
  Eraser,
  FolderOpen,
  FolderTree,
  HardDrive,
  KeyRound,
  ListX,
  Loader2,
  RefreshCw,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { IconTile, type Tone } from "@/components/app/icon-tile";
import { ListRow } from "@/components/app/list-group";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes, libraryDb, markDirty, type Source, sourceLabel, useLive } from "@/features/library";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useT } from "@/i18n/client";
import { androidShell, inApp } from "@/infrastructure/native";
import { uploadEngine } from "../engine";
import { parseExcludeText } from "../exclude";
import { countUnfinished, countWaitingForAccess } from "../overview";
import {
  chooseFolders,
  folderPermission,
  reconnectFolder,
  removeSource,
  requeueBlocked,
  scanFolderSource,
  skippedIn,
  sourceContents,
  type FolderContents,
  type PermissionStatus,
} from "../sources";
import { FolderDialog } from "./folder-dialog";

export interface SourceStats {
  files: number;
  bytes: number;
}

/** A backed-up folder or phone: one row, with everything about it behind a press. */
export function SourceCard({
  source,
  tone,
  stats,
  onFreeSpace,
}: {
  source: Source;
  tone: Tone;
  stats: SourceStats;
  onFreeSpace: (s: Source) => void;
}) {
  const t = useT();
  const ago = useRelativeTime();
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [scanning, setScanning] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [choosing, setChoosing] = useState<FolderContents | null>(null);
  const folder = source.kind === "folder";
  const name = sourceLabel(source, t);
  const { data: waitingForAccess } = useLive(
    `access-${source.id}`,
    () => countWaitingForAccess(source.id),
    0,
    { tables: ["queue"], throttleMs: 1500 },
  );

  const { data: left } = useLive(`left-${source.id}`, () => countUnfinished(source.id), 0, {
    tables: ["queue"],
    throttleMs: 1500,
  });

  useEffect(() => {
    if (!folder) return;
    let live = true;
    void folderPermission(source.id).then((p) => live && setPermission(p));
    return () => {
      live = false;
    };
  }, [folder, source.id]);

  const rescan = async () => {
    const asked = await folderPermission(source.id, true).catch(() => "denied" as const);
    if (asked !== "granted") {
      setPermission("prompt");
      // Some browsers (Android's Chrome) answer without asking: choosing the folder again works there.
      setReconnecting(true);
      return;
    }
    setPermission("granted");
    await scanAfterAccess();
  };

  const choose = async () => {
    const contents = await sourceContents(source.id).catch(() => null);
    if (contents) setChoosing(contents);
    // No access to the folder now: this asks for it.
    else await rescan();
  };

  const reconnect = async () => {
    const result = await reconnectFolder(source.id).catch(() => "cancelled" as const);
    if (result === "different") {
      toast.error(t("upload.reconnect.different", { name }));
      return;
    }
    if (result !== "granted") return;
    setReconnecting(false);
    setPermission("granted");
    toast.success(t("upload.reconnect.done", { name }));
    await scanAfterAccess();
  };

  const scanAfterAccess = async () => {
    await requeueBlocked(source.id);
    uploadEngine.unblock(source.id);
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
  // Files waiting for access also need the button, even when the browser says access is fine.
  const needsPermission =
    folder && (permission === "prompt" || permission === "denied" || waitingForAccess > 0);

  const checked = source.lastScanAt
    ? t("upload.source.lastScan", { when: ago(source.lastScanAt) })
    : t("upload.source.neverScanned");
  const summary = t("upload.source.files", { count: stats.files, size: formatBytes(stats.bytes) });
  const state =
    scanning === null
      ? left > 0
        ? t("upload.source.waiting", { count: left })
        : checked
      : t("upload.source.scanning", { count: scanning });
  const leave = (next: () => void) => () => {
    setOpen(false);
    next();
  };

  const scan = needsPermission ? (
    <Button size="sm" onClick={() => void rescan()} title={t("upload.source.permissionHint")}>
      <KeyRound aria-hidden="true" />
      {t("upload.source.permission")}
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => void rescan()}
      disabled={scanning !== null}
      aria-label={`${t("upload.source.rescan")}: ${name}`}
      title={t("upload.source.rescan")}
      className="text-muted-foreground"
    >
      {scanning !== null ? (
        <Loader2 aria-hidden="true" className="animate-spin" />
      ) : (
        <RefreshCw aria-hidden="true" />
      )}
    </Button>
  );
  const body = (
    <>
      <IconTile icon={Icon} tone={tone} className="size-11" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-[0.9375rem] font-semibold md:text-sm">{name}</span>
        <span className="text-[0.8125rem] text-muted-foreground nums md:text-xs">{summary}</span>
        {folder ? (
          <span className="text-[0.8125rem] text-muted-foreground nums md:text-xs">{state}</span>
        ) : null}
      </span>
    </>
  );
  const row = "flex min-h-20 min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left md:px-5";

  return (
    <div className="flex items-center pr-3">
      {folder ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className={`${row} outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted`}
        >
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
      {folder ? scan : null}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="break-words">{name}</DialogTitle>
            <DialogDescription className="nums">{summary}</DialogDescription>
          </DialogHeader>
          <div className="divide-y rounded-2xl bg-muted/60">
            <Toggle
              id={`sync-${source.id}`}
              label={t("upload.source.autoSync")}
              hint={t(inApp() ? "upload.source.autoSyncHintApp" : "upload.source.autoSyncHint")}
              checked={source.autoSync}
              onChange={(v) => void setAutoSync(v)}
            />
            <Toggle
              id={`media-${source.id}`}
              label={t("upload.source.mediaOnly")}
              hint={t("upload.source.mediaOnlyHint")}
              checked={Boolean(source.mediaOnly)}
              onChange={(v) => void setMediaOnly(v)}
            />
          </div>
          <div className="divide-y overflow-hidden rounded-2xl bg-muted/60">
            <ListRow
              icon={RefreshCw}
              title={t("upload.source.rescan")}
              sub={state}
              onClick={() => void rescan()}
              disabled={scanning !== null}
            />
            <ListRow icon={FolderTree} title={t("folders.choose")} onClick={leave(() => void choose())} />
            <ListRow
              icon={ListX}
              title={t("upload.source.excludes")}
              onClick={leave(() => setEditing(true))}
            />
            {/* The Android app may only read. */}
            {androidShell() ? null : (
              <ListRow
                icon={Eraser}
                title={t("upload.source.freeSpace")}
                onClick={leave(() => onFreeSpace(source))}
              />
            )}
            <ListRow
              icon={Trash2}
              title={t("upload.source.remove")}
              destructive
              onClick={leave(() => setRemoving(true))}
            />
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("upload.source.removeTitle", { name })}
        body={t("upload.source.removeBody")}
        confirmLabel={t("upload.source.remove")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={() => removeSource(source.id)}
      />
      <ConfirmDialog
        open={reconnecting}
        onOpenChange={setReconnecting}
        title={t("upload.reconnect.title", { name })}
        body={t("upload.reconnect.body", { name })}
        confirmLabel={t("upload.reconnect.action")}
        cancelLabel={t("common.cancel")}
        onConfirm={reconnect}
      />
      <FolderDialog
        contents={choosing}
        skipped={skippedIn(source)}
        onClose={() => setChoosing(null)}
        onConfirm={(skip) => {
          setChoosing(null);
          void chooseFolders(source.id, skip).then(rescan);
        }}
      />
      <ExcludesDialog source={source} open={editing} onOpenChange={setEditing} />
    </div>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <Label htmlFor={id} className="text-[0.9375rem] font-medium md:text-sm">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">
          {hint}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(Boolean(v))}
        aria-describedby={`${id}-hint`}
      />
    </div>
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
      <DialogContent>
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
