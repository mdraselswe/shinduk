"use client";

import {
  FileUp,
  FolderPlus,
  FolderUp,
  Images,
  MonitorUp,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { ProgressBar } from "@/components/app/progress-ring";
import { ScreenHeader } from "@/components/app/screen-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  const { data } = useLive(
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

  return (
    <div className="mx-auto max-w-5xl">
      <ScreenHeader title={t("upload.title")} sub={t("upload.sub")} />

      <BackupStatus
        sources={data.sources}
        health={{
          waiting: data.counts.waiting,
          failed: data.counts.failed,
          lastFinishedAt: data.lastUploadAt,
        }}
      />

      <section
        aria-label={t("upload.drop")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void onDrop(e)}
        className={cn(
          "mb-8 grid gap-4 rounded-2xl border-2 border-dashed p-4 transition-colors duration-(--motion-fast) sm:p-6",
          dragging ? "border-primary bg-primary/5" : "border-border",
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {folderApi ? (
            <PickCard
              icon={MonitorUp}
              title={t("upload.allMedia.title")}
              sub={t("upload.allMedia.sub")}
              onClick={() => void addAllMedia()}
              primary
            />
          ) : null}
          {folderApi ? (
            <PickCard
              icon={FolderPlus}
              title={t("upload.addFolder")}
              sub={t("upload.addFolderSub")}
              onClick={() => void addFolder()}
              primary
            />
          ) : null}
          <PickCard
            icon={Images}
            title={t("upload.pickPhotos")}
            sub={t("upload.pickSub")}
            onClick={() => photos.current?.click()}
            primary={!folderApi}
          />
          <PickCard icon={FileUp} title={t("upload.pickFiles")} onClick={() => files.current?.click()} />
          {!folderApi ? (
            <PickCard
              icon={FolderUp}
              title={t("upload.pickFolder")}
              onClick={() => folder.current?.click()}
            />
          ) : null}
        </div>
        <p className="text-center text-sm text-muted-foreground" aria-live="polite">
          {dragging ? t("upload.dropActive") : t("upload.drop")}
        </p>
        {!folderApi ? (
          <p className="text-center text-xs text-muted-foreground">{t("upload.noFolderApi")}</p>
        ) : null}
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
        {platform !== "other" ? <PhoneGuide platform={platform} /> : <PcStartup />}
      </section>

      <section aria-labelledby="sources-h" className="mb-10">
        <h2 id="sources-h" className="mb-3 font-heading text-lg font-semibold">
          {t("upload.sources")}
        </h2>
        {data.sources.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {data.sources.map((s) => (
              <SourceCard
                key={s.id}
                source={s}
                stats={data.stats[s.id] ?? { files: 0, bytes: 0 }}
                onFreeSpace={setFreeing}
              />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t("upload.noSources")}</p>
        )}
      </section>

      <QueueSection queue={data.queue} counts={data.counts} />
      <FreeSpaceDialog source={freeing} onClose={() => setFreeing(null)} />
    </div>
  );
}

function PickCard({
  icon: Icon,
  title,
  sub,
  onClick,
  primary = false,
}: {
  icon: typeof FileUp;
  title: string;
  sub?: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "grid content-start gap-2 rounded-xl border p-4 text-left transition-[transform,background-color] duration-(--motion-fast) ease-(--ease-out) hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        primary ? "border-primary/30 bg-primary/5 hover:bg-primary/10" : "bg-card hover:bg-muted",
        primary && "sm:col-span-2",
      )}
    >
      <Icon aria-hidden="true" className={cn("size-6", primary ? "text-primary" : "text-muted-foreground")} />
      <span className="font-medium">{title}</span>
      {sub ? <span className="text-sm text-pretty text-muted-foreground">{sub}</span> : null}
    </button>
  );
}

function stateVariant(state: QueueItem["state"]): "default" | "secondary" | "outline" | "destructive" {
  if (state === "failed") return "destructive";
  if (state === "uploading" || state === "reading") return "default";
  if (state === "done" || state === "skipped") return "secondary";
  return "outline";
}

function errorText(t: ReturnType<typeof useT>, error: string | null): string | null {
  if (!error) return null;
  if (error === "file-missing" || error === "vault-locked" || error === "auth" || error === "repick")
    return t(`upload.err.${error}`);
  if (error.startsWith("flood:")) return t("upload.err.flood", { seconds: error.slice(6) });
  if (error === "stalled" || error === "timeout") return t("upload.err.stalled");
  return t("upload.err.generic", { error });
}

function QueueSection({ queue, counts }: { queue: QueueItem[]; counts: Overview["counts"] }) {
  const t = useT();
  const engine = useUploadEngine();
  const active = new Map(engine.active.map((a) => [a.id, a]));
  return (
    <section aria-labelledby="queue-h">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id="queue-h" className="mr-auto font-heading text-lg font-semibold">
          {t("upload.queue")}
        </h2>
        {engine.paused ? (
          <Button size="sm" onClick={() => uploadEngine.resume()}>
            <Play aria-hidden="true" />
            {t("upload.resume")}
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => uploadEngine.pause()} disabled={!counts.waiting}>
            <Pause aria-hidden="true" />
            {t("upload.pause")}
          </Button>
        )}
        {counts.failed ? (
          <Button size="sm" variant="outline" onClick={() => void uploadEngine.retryFailed()}>
            <RotateCcw aria-hidden="true" />
            {t("upload.retry")}
          </Button>
        ) : null}
        {counts.finished ? (
          <Button size="sm" variant="ghost" onClick={() => void uploadEngine.clearFinished()}>
            <Sparkles aria-hidden="true" />
            {t("upload.clear")}
          </Button>
        ) : null}
      </div>
      {queue.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
          {t("upload.queueEmpty")}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {queue.map((q) => {
            const live = active.get(q.id);
            const done = live?.done ?? q.uploaded;
            const err = q.state === "failed" ? errorText(t, q.error) : null;
            return (
              <li key={q.id} className="grid gap-1.5 px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{q.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{q.path}</span>
                  </span>
                  <span className="hidden text-xs text-muted-foreground tabular-nums sm:block">
                    {formatBytes(q.size)}
                  </span>
                  <Badge variant={stateVariant(q.state)}>{t(`upload.state.${q.state}`)}</Badge>
                  {q.state === "queued" || q.state === "paused" || q.state === "failed" ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${t("upload.cancel")}: ${q.name}`}
                      onClick={() => void uploadEngine.cancel(q.id)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
                {q.state === "uploading" || q.state === "reading" ? (
                  <ProgressBar value={q.size ? done / q.size : 0} label={q.name} />
                ) : null}
                {err ? <p className="text-xs text-destructive">{err}</p> : null}
                {q.state === "skipped" && q.skipReason ? (
                  <p className="text-xs text-muted-foreground">{t(`upload.skip.${q.skipReason}`)}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
