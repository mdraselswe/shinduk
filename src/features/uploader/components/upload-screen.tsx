"use client";

import {
  Check,
  ChevronRight,
  FileUp,
  FolderPlus,
  FolderUp,
  Images,
  MonitorUp,
  Smartphone,
  Pause,
  Play,
  RotateCcw,
  X,
  type LucideIcon,
  Trash2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { ProgressRing } from "@/components/app/progress-ring";
import { ListGroup } from "@/components/app/list-group";
import { Screen } from "@/components/app/screen";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/config";
import { formatBytes, libraryDb, useLive, type QueueItem, type Source } from "@/features/library";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { uploadEngine } from "../engine";
import { filesFromDrop, monthFolder, takeSharedFiles } from "../inbox";
import {
  addFolderSource,
  canPickFolders,
  ensureDeviceSource,
  pickFolder,
  queuePicked,
  queuePickedFiles,
  scanFolderSource,
  type PickResult,
} from "../sources";
import { phonePlatform } from "../platform";
import { useUploadEngine } from "../use-upload-engine";
import { BackupStatus } from "./backup-status";
import { FreeSpaceDialog } from "./free-space-dialog";
import { PcStartup } from "./pc-startup";
import { PhoneGuide } from "./phone-guide";
import { SourceCard, type SourceStats } from "./source-card";

interface Overview {
  sources: Source[];
  stats: Record<string, SourceStats>;
  queue: QueueItem[];
  counts: { waiting: number; failed: number; finished: number };
  lastUploadAt: number | null;
}

async function loadOverview(): Promise<Overview> {
  const db = libraryDb();
  const [sources, queue] = await Promise.all([
    db.sources.filter((s) => s.kind !== "vault").toArray(),
    db.queue.toArray(),
  ]);
  const stats: Record<string, SourceStats> = {};
  let lastUploadAt: number | null = null;
  await db.files.each((f) => {
    if (f.trashedAt) return;
    if (!f.vault && (lastUploadAt === null || f.uploadedAt > lastUploadAt)) lastUploadAt = f.uploadedAt;
    const s = (stats[f.sourceId] ??= { files: 0, bytes: 0 });
    s.files += 1;
    s.bytes += f.size;
  });
  const order: Record<QueueItem["state"], number> = {
    uploading: 0,
    reading: 0,
    queued: 1,
    paused: 1,
    failed: 2,
    done: 3,
    skipped: 3,
  };
  queue.sort((a, b) => order[a.state] - order[b.state] || b.updatedAt - a.updatedAt);
  const counts = { waiting: 0, failed: 0, finished: 0 };
  for (const q of queue) {
    if (q.state === "failed") counts.failed += 1;
    else if (q.state === "done" || q.state === "skipped") counts.finished += 1;
    else counts.waiting += 1;
  }
  return {
    sources: sources.sort((a, b) => a.createdAt - b.createdAt),
    stats,
    queue: queue.slice(0, 150),
    counts,
    lastUploadAt,
  };
}

async function queueDevice(
  files: File[],
  label: string,
  byMonth: boolean,
  onProgress?: (checked: number, total: number) => void,
): Promise<PickResult> {
  const source = await ensureDeviceSource("device", label);
  const groups = new Map<string, File[]>();
  for (const f of files) {
    const key = byMonth ? monthFolder(f.lastModified || Date.now(), site.i18n.timeZone) : "";
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const result = await queuePicked(
    source.id,
    [...groups].map(([folder, list]) => ({ folder, files: list })),
    onProgress ? { onProgress } : {},
  );
  if (result.queued) uploadEngine.kick();
  return result;
}

export function UploadScreen() {
  const t = useT();
  const params = useSearchParams();
  const { data, loading } = useLive(
    "upload-screen",
    loadOverview,
    {
      sources: [],
      stats: {},
      queue: [],
      counts: { waiting: 0, failed: 0, finished: 0 },
      lastUploadAt: null,
    },
    { tables: ["files", "sources", "queue"], throttleMs: 1000 },
  );
  const [dragging, setDragging] = useState(false);
  const [freeing, setFreeing] = useState<Source | null>(null);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const folderApi = canPickFolders();
  const platform = phonePlatform();
  const phoneLabel = t("upload.source.phone");

  const announce = (count: number) =>
    count ? toast.success(t("upload.queued", { count })) : toast(t("upload.nothingNew"));
  const announcePick = ({ queued, already }: PickResult) => {
    if (queued && already) toast.success(t("upload.pickSummary", { queued, already }));
    else if (already) toast(t("upload.allBackedUp", { count: already }));
    else announce(queued);
  };

  const takeInbox = useEffectEvent(async () => {
    const shared = await takeSharedFiles();
    if (shared.length) announcePick(await queueDevice(shared, phoneLabel, true));
  });
  const shared = params.get("shared");
  useEffect(() => {
    if (shared) void takeInbox();
  }, [shared]);

  const addMediaFolder = async (handle: FileSystemDirectoryHandle) => {
    const source = await addFolderSource(handle, { autoSync: true, mediaOnly: true });
    const result = await scanFolderSource(source.id);
    announce(result.queued);
    if (result.queued) uploadEngine.kick();
  };

  // "Everything on this PC": Pictures first, then offer Videos (each needs its own click to allow).
  const addAllMedia = async () => {
    const pictures = await pickFolder("pictures");
    if (!pictures) return;
    await addMediaFolder(pictures);
    toast(t("upload.allMedia.videosToo"), {
      duration: 20_000,
      action: {
        label: t("upload.allMedia.addVideos"),
        onClick: () =>
          void (async () => {
            const videos = await pickFolder("videos");
            if (videos) await addMediaFolder(videos);
          })(),
      },
    });
  };

  const addFolder = async () => {
    const handle = await pickFolder();
    if (!handle) return;
    const source = await addFolderSource(handle, { autoSync: true });
    const result = await scanFolderSource(source.id);
    announce(result.queued);
    if (result.queued) uploadEngine.kick();
  };

  const onPick = (byMonth: boolean) => async (e: ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!list.length) return;
    const id = toast.loading(t("upload.checking", { checked: 0, total: list.length }));
    try {
      const result = await queueDevice(list, phoneLabel, byMonth, (checked, total) =>
        toast.loading(t("upload.checking", { checked, total }), { id }),
      );
      toast.dismiss(id);
      announcePick(result);
    } catch (error) {
      // Usually the browser's storage is full (a small pick is kept there until uploaded).
      console.error("Could not queue files:", error);
      toast.error(t("upload.queueFailed"), { id });
    }
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const items = [...e.dataTransfer.items];
    // Chrome/Edge: a dropped folder becomes a real, watched source.
    const handles = await Promise.all(
      items.map(
        (i) =>
          (
            i as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }
          ).getAsFileSystemHandle?.() ?? null,
      ),
    );
    const dirs = handles.filter((h): h is FileSystemDirectoryHandle => h?.kind === "directory");
    let queued = 0;
    for (const dir of dirs) {
      const source = await addFolderSource(dir, { autoSync: true });
      queued += (await scanFolderSource(source.id)).queued;
    }
    if (dirs.length && queued) uploadEngine.kick();
    if (dirs.length < handles.filter(Boolean).length || !dirs.length) {
      const loose = await filesFromDrop(e.dataTransfer.items);
      const plain = loose.filter((l) => !dirs.some((d) => l.path.startsWith(`${d.name}/`)));
      if (plain.length) {
        const source = await ensureDeviceSource("device", phoneLabel);
        const withPath = plain.map(({ file, path }) => {
          Object.defineProperty(file, "webkitRelativePath", { value: path });
          return file;
        });
        queued += await queuePickedFiles(source.id, withPath);
        uploadEngine.kick();
      }
    }
    announce(queued);
  };

  const hasDrag = (e: DragEvent) => e.dataTransfer.types.includes("Files");

  return (
    <Screen title={t("upload.title")} width="wide">
      <div
        onDragOver={(e) => {
          if (!hasDrag(e)) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => void onDrop(e)}
        className="relative flex min-h-[calc(100dvh-10rem)] flex-col gap-7 lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-8"
      >
        <div className="max-lg:contents lg:grid lg:gap-8">
          <div className="empty:hidden max-lg:order-1">
            {loading ? (
              <Skeleton className="h-19 w-full rounded-xl" />
            ) : (
              <BackupStatus
                sources={data.sources}
                health={{
                  waiting: data.counts.waiting,
                  failed: data.counts.failed,
                  lastFinishedAt: data.lastUploadAt,
                }}
              />
            )}
          </div>
          {data.sources.length ? (
            <div className="max-lg:order-3">
              <ListGroup title={t("upload.sources")}>
                {data.sources.map((s) => (
                  <SourceCard
                    key={s.id}
                    source={s}
                    stats={data.stats[s.id] ?? { files: 0, bytes: 0 }}
                    onFreeSpace={setFreeing}
                  />
                ))}
              </ListGroup>
            </div>
          ) : null}
          <div className="max-lg:order-4">
            <QueueSection queue={data.queue} counts={data.counts} onRepick={() => photos.current?.click()} />
          </div>
        </div>

        <div className="max-lg:contents lg:grid lg:gap-8">
          <ListGroup
            title={t("upload.add")}
            note={folderApi ? t("upload.drop") : platform === "other" ? t("upload.noFolderApi") : undefined}
            className="max-lg:order-2"
          >
            {folderApi ? (
              <>
                <PickRow
                  icon={platform === "android" ? Smartphone : MonitorUp}
                  title={t(platform === "android" ? "upload.allMedia.titlePhone" : "upload.allMedia.title")}
                  sub={t(platform === "android" ? "upload.allMedia.subPhone" : "upload.allMedia.sub")}
                  onClick={() => void addAllMedia()}
                />
                <PickRow
                  icon={FolderPlus}
                  title={t("upload.addFolder")}
                  sub={t("upload.addFolderSub")}
                  onClick={() => void addFolder()}
                />
              </>
            ) : null}
            <PickRow
              icon={Images}
              title={t("upload.pickPhotos")}
              {...(folderApi ? {} : { sub: t("upload.pickSub") })}
              onClick={() => photos.current?.click()}
            />
            {!folderApi ? (
              <PickRow
                icon={FolderUp}
                title={t("upload.pickFolder")}
                onClick={() => folder.current?.click()}
              />
            ) : null}
            <PickRow icon={FileUp} title={t("upload.pickFiles")} onClick={() => files.current?.click()} />
          </ListGroup>
          <div className="empty:hidden max-lg:order-5">
            {platform !== "other" ? <PhoneGuide platform={platform} /> : <PcStartup />}
          </div>
        </div>

        <input
          ref={photos}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          onChange={(e) => void onPick(true)(e)}
        />
        <input ref={files} type="file" multiple hidden onChange={(e) => void onPick(false)(e)} />
        <input
          ref={folder}
          type="file"
          multiple
          hidden
          onChange={(e) => void onPick(false)(e)}
          {...({ webkitdirectory: "" } as Record<string, string>)}
        />
        {dragging ? (
          <p
            role="status"
            className="pointer-events-none fixed inset-3 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-background/90 text-lg font-semibold md:left-19 lg:left-65"
          >
            {t("upload.dropActive")}
          </p>
        ) : null}
      </div>
      <FreeSpaceDialog source={freeing} onClose={() => setFreeing(null)} />
    </Screen>
  );
}

function PickRow({
  icon: Icon,
  title,
  sub,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  sub?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-15 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-tint text-primary">
        <Icon aria-hidden="true" className="size-4.5" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-[0.9375rem] font-medium md:text-sm">{title}</span>
        {sub ? (
          <span className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{sub}</span>
        ) : null}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/60" />
    </button>
  );
}

function errorText(t: ReturnType<typeof useT>, error: string | null): string | null {
  if (!error) return null;
  const known = (
    ["file-missing", "permission", "vault-locked", "auth", "repick", "unreadable"] as const
  ).find((e) => e === error);
  if (known) return t(`upload.err.${known}`);
  if (error.startsWith("flood:")) return t("upload.err.flood", { seconds: error.slice(6) });
  if (error === "stalled" || error === "timeout") return t("upload.err.stalled");
  return t("upload.err.generic", { error });
}

function QueueSection({
  queue,
  counts,
  onRepick,
}: {
  queue: QueueItem[];
  counts: Overview["counts"];
  onRepick: () => void;
}) {
  const t = useT();
  const engine = useUploadEngine();
  const active = new Map(engine.active.map((a) => [a.id, a]));
  const [clearing, setClearing] = useState(false);
  const lost = queue.filter(
    (q) => q.state === "failed" && (q.error === "repick" || q.error === "unreadable"),
  ).length;
  return (
    <>
      {lost ? (
        <div className="flex flex-col gap-3 rounded-xl border-(length:--border-w) border-(--line) bg-card p-4 shadow-(--shadow-card) sm:flex-row sm:items-center">
          <p className="flex-1 text-sm">
            <span className="font-medium">{t("upload.repick.title", { count: lost })}</span>{" "}
            <span className="text-muted-foreground">{t("upload.repick.body")}</span>
          </p>
          <Button size="sm" onClick={onRepick}>
            <Images aria-hidden="true" />
            {t("upload.repick.action")}
          </Button>
        </div>
      ) : null}
      <ListGroup
        title={t("upload.queue")}
        {...(counts.waiting ? { note: t("upload.keepOpen") } : {})}
        action={
          <span className="-mr-2 flex">
            {counts.failed ? (
              <Button size="sm" variant="ghost" onClick={() => void uploadEngine.retryFailed()}>
                <RotateCcw aria-hidden="true" />
                {t("upload.retry")}
              </Button>
            ) : null}
            {counts.finished && !counts.waiting && !counts.failed ? (
              <Button size="sm" variant="ghost" onClick={() => void uploadEngine.clearFinished()}>
                {t("upload.clear")}
              </Button>
            ) : null}
            {counts.waiting || counts.failed ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() => setClearing(true)}
              >
                <Trash2 aria-hidden="true" />
                {t("upload.clearAll")}
              </Button>
            ) : null}
            <ConfirmDialog
              open={clearing}
              onOpenChange={setClearing}
              title={t("upload.clearAllTitle")}
              body={t("upload.clearAllBody", { count: queue.length })}
              confirmLabel={t("upload.clearAll")}
              cancelLabel={t("common.cancel")}
              destructive
              onConfirm={async () => {
                await uploadEngine.clearQueue();
                setClearing(false);
                toast.success(t("upload.clearedAll"));
              }}
            />
            {engine.paused ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-primary"
                onClick={() => uploadEngine.resume()}
              >
                <Play aria-hidden="true" />
                {t("upload.resume")}
              </Button>
            ) : counts.waiting ? (
              <Button size="sm" variant="ghost" onClick={() => uploadEngine.pause()}>
                <Pause aria-hidden="true" />
                {t("upload.pause")}
              </Button>
            ) : null}
          </span>
        }
      >
        {queue.length === 0 ? (
          <p className="px-4 py-3.5 text-sm text-muted-foreground">{t("upload.queueEmpty")}</p>
        ) : (
          <ul className="divide-y">
            {queue.map((q) => {
              const live = active.get(q.id);
              const working = q.state === "uploading" || q.state === "reading";
              const problem = q.state === "failed" || q.error === "permission" ? errorText(t, q.error) : null;
              const skipped = q.state === "skipped" && q.skipReason ? t(`upload.skip.${q.skipReason}`) : null;
              return (
                <li
                  key={q.id}
                  className="relative flex min-h-15 items-center gap-3 py-2 pr-2 pl-4 [contain-intrinsic-size:auto_60px] [content-visibility:auto]"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-[0.9375rem] md:text-sm">{q.name}</span>
                    <span
                      className={cn(
                        "text-[0.8125rem] text-pretty text-muted-foreground nums md:text-xs",
                        problem ? "text-destructive" : "truncate",
                      )}
                    >
                      {problem ??
                        skipped ??
                        (live && q.size
                          ? `${formatBytes(live.done)} / ${formatBytes(q.size)}`
                          : `${t(`upload.state.${q.state}`)}, ${formatBytes(q.size)}`)}
                    </span>
                  </span>
                  {working ? (
                    <ProgressRing
                      value={q.size ? (live?.done ?? q.uploaded) / q.size : null}
                      size={22}
                      label={q.name}
                    />
                  ) : null}
                  {q.state === "done" || q.state === "skipped" ? (
                    <Check aria-hidden="true" className="mr-3 size-4.5 text-success" />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground"
                      aria-label={`${t("upload.cancel")}: ${q.name}`}
                      onClick={() => void uploadEngine.cancel(q.id)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </ListGroup>
    </>
  );
}
