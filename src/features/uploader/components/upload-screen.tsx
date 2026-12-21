"use client";

import {
  Check,
  ChevronRight,
  FileUp,
  FolderPlus,
  FolderUp,
  ImageDown,
  MessagesSquare,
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
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog, useConfirm } from "@/components/app/confirm-dialog";
import { ProgressRing } from "@/components/app/progress-ring";
import { IconTile, toneAt, type Tone } from "@/components/app/icon-tile";
import { ListGroup } from "@/components/app/list-group";
import { Screen } from "@/components/app/screen";
import { Button } from "@/components/ui/button";
import { site } from "@/config";
import { formatBytes, useLive, type QueueItem, type Source } from "@/features/library";
import { useLocale, useT } from "@/i18n/client";
import { ROUTES } from "@/config/routes";
import { localeHref } from "@/lib/locale-href";
import { androidShell, inApp, phoneStorage } from "@/infrastructure/native";
import { cn } from "@/lib/utils";
import { uploadEngine } from "../engine";
import { filesFromDrop, monthFolder, takeSharedFiles } from "../inbox";
import {
  addFolderSource,
  canPickFolders,
  ensureDeviceSource,
  folderContents,
  letGoOfPick,
  pickFolder,
  queuePicked,
  queuePickedFiles,
  scanFolderSource,
  skippedBefore,
  takeFolder,
  type FolderContents,
  type PickResult,
} from "../sources";
import { markPicking, pickEnded, takeLostPick } from "../pick-guard";
import { phonePlatform } from "@/lib/phone-platform";
import { useUploadEngine } from "../use-upload-engine";
import { loadLibraryStats, loadQueueOverview, type QueueOverview } from "../overview";
import { BackupStatus, BackupStatusSkeleton } from "./backup-status";
import { DeviceApp } from "./device-app";
import { PhoneBackupDialog } from "./phone-backup-dialog";
import { TakeoutDialog } from "./takeout-dialog";
import { FolderDialog } from "./folder-dialog";
import { FreeSpaceDialog } from "./free-space-dialog";
import { PhoneGuide } from "./phone-guide";
import { SourceCard } from "./source-card";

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
    const group = groups.get(key);
    if (group) group.push(f);
    else groups.set(key, [f]);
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
  const router = useRouter();
  const locale = useLocale();
  const { data, loading } = useLive(
    "upload-queue",
    loadQueueOverview,
    { sources: [], queue: [], counts: { waiting: 0, failed: 0, finished: 0 }, lost: 0 },
    { tables: ["queue", "sources"], throttleMs: 1000, keep: true },
  );
  // Walks every file in the library: during uploads it refreshes every few seconds, not every second.
  const { data: library, loading: libraryLoading } = useLive(
    "upload-library",
    loadLibraryStats,
    { stats: {}, lastUploadAt: null },
    { tables: ["files"], throttleMs: 8000, keep: true },
  );
  const [dragging, setDragging] = useState(false);
  const [freeing, setFreeing] = useState<Source | null>(null);
  const [takeout, setTakeout] = useState(false);
  const [wholePhone, setWholePhone] = useState(false);
  const [canWholePhone, setCanWholePhone] = useState(false);
  useEffect(() => {
    let live = true;
    void phoneStorage().then((state) => live && setCanWholePhone(state !== null));
    return () => {
      live = false;
    };
  }, []);
  /** A folder with folders in it, while the person says which to take. */
  const [choosing, setChoosing] = useState<{
    handle: FileSystemDirectoryHandle;
    contents: FolderContents;
    skipped: readonly string[];
  } | null>(null);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const folderApi = canPickFolders();
  const platform = phonePlatform();
  const phoneLabel = t("upload.source.phone");

  const announce = (count: number) =>
    count ? toast.success(t("upload.queued", { count })) : toast(t("upload.nothingNew"));
  const announcePick = ({ queued, already, unreadable }: PickResult) => {
    if (queued && already) toast.success(t("upload.pickSummary", { queued, already }));
    else if (already) toast(t("upload.allBackedUp", { count: already }));
    else if (queued || !unreadable) announce(queued);
    if (unreadable) toast.warning(t("upload.unreadable", { count: unreadable }), { duration: 15_000 });
  };

  // The phone closed Shinduk while getting a big pick ready: say so instead of showing nothing.
  const lostPick = useEffectEvent(() => {
    if (takeLostPick()) toast.warning(t("upload.pickLost"), { duration: 30_000 });
  });
  useEffect(() => lostPick(), []);

  /** Opens a picker; on a phone, leaves a note in case the phone closes Shinduk meanwhile. */
  const openPicker = (input: HTMLInputElement | null) => {
    if (!input) return;
    if (platform !== "other") {
      markPicking();
      // A closed picker without files ends the pick too (React has no onCancel for inputs).
      input.addEventListener("cancel", () => pickEnded(), { once: true });
    }
    input.click();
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

  const backUpFolder = async (handle: FileSystemDirectoryHandle, skip?: string[]) => {
    const { source, within } = await takeFolder(handle, skip);
    if (within) toast(t("folders.within", { name: source.label }));
    const result = await scanFolderSource(source.id);
    announce(result.queued);
    if (result.queued) uploadEngine.kick();
  };

  const addFolder = async () => {
    const handle = await pickFolder();
    if (!handle) return;
    const contents = await folderContents(handle);
    if (contents.folders.length < 2) return backUpFolder(handle);
    setChoosing({ handle, contents, skipped: await skippedBefore(handle) });
  };

  const onPick = (byMonth: boolean) => async (e: ChangeEvent<HTMLInputElement>) => {
    pickEnded();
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
        className="relative flex min-h-[calc(100dvh-10rem)] flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-7"
      >
        <div className="max-lg:contents lg:grid lg:gap-7">
          <div className="empty:hidden max-lg:order-1">
            {loading || libraryLoading ? (
              <BackupStatusSkeleton />
            ) : (
              <BackupStatus
                sources={data.sources}
                health={{
                  waiting: data.counts.waiting,
                  failed: data.counts.failed,
                  lastFinishedAt: library.lastUploadAt,
                }}
              />
            )}
          </div>
          {data.sources.length ? (
            <div className="max-lg:order-3">
              <ListGroup title={t("upload.sources")}>
                {data.sources.map((s, i) => (
                  <SourceCard
                    key={s.id}
                    source={s}
                    tone={toneAt(i)}
                    stats={library.stats[s.id] ?? { files: 0, bytes: 0 }}
                    onFreeSpace={setFreeing}
                  />
                ))}
              </ListGroup>
            </div>
          ) : null}
          <div className="max-lg:order-4">
            <QueueSection
              queue={data.queue}
              counts={data.counts}
              lost={data.lost}
              onRepick={() => openPicker(photos.current)}
            />
          </div>
        </div>

        <div className="max-lg:contents lg:grid lg:gap-7">
          <ListGroup
            title={t("upload.add")}
            note={folderApi ? t("upload.drop") : platform === "other" ? t("upload.noFolderApi") : undefined}
            className="max-lg:order-2"
          >
            {folderApi ? (
              <>
                {canWholePhone ? (
                  <PickRow
                    icon={Smartphone}
                    tone={1}
                    title={t("phone.row")}
                    sub={t("phone.rowSub")}
                    onClick={() => setWholePhone(true)}
                  />
                ) : null}
                <PickRow
                  icon={platform === "android" ? Smartphone : MonitorUp}
                  tone={1}
                  title={t(platform === "android" ? "upload.allMedia.titlePhone" : "upload.allMedia.title")}
                  sub={t(
                    androidShell()
                      ? "upload.allMedia.subApp"
                      : platform === "android"
                        ? "upload.allMedia.subPhone"
                        : "upload.allMedia.sub",
                  )}
                  onClick={() => void addAllMedia()}
                />
                <PickRow
                  icon={FolderPlus}
                  tone={3}
                  title={t("upload.addFolder")}
                  sub={t(inApp() ? "upload.addFolderSubApp" : "upload.addFolderSub")}
                  onClick={() => void addFolder()}
                />
                <PickRow
                  icon={MessagesSquare}
                  tone={4}
                  title={t("chats.row")}
                  sub={t("chats.rowSub")}
                  onClick={() => router.push(localeHref(locale, ROUTES.chats))}
                />
                <PickRow
                  icon={ImageDown}
                  tone={5}
                  title={t("takeout.row")}
                  sub={t("takeout.rowSub")}
                  onClick={() => setTakeout(true)}
                />
              </>
            ) : null}
            <PickRow
              icon={Images}
              tone={2}
              title={t("upload.pickPhotos")}
              {...(folderApi ? {} : { sub: t(platform === "ios" ? "upload.pickSubIos" : "upload.pickSub") })}
              onClick={() => openPicker(photos.current)}
            />
            {!folderApi ? (
              <PickRow
                icon={FolderUp}
                tone={3}
                title={t("upload.pickFolder")}
                onClick={() => openPicker(folder.current)}
              />
            ) : null}
            <PickRow
              icon={FileUp}
              tone={4}
              title={t("upload.pickFiles")}
              onClick={() => openPicker(files.current)}
            />
          </ListGroup>
          <div className="grid gap-4 empty:hidden max-lg:order-5">
            <DeviceApp />
            {platform !== "other" && !androidShell() ? <PhoneGuide platform={platform} /> : null}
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
            className="pointer-events-none fixed inset-5 z-50 grid place-items-center rounded-3xl border-2 border-dashed border-primary bg-background/92 text-2xl font-bold md:left-(--side-w)"
          >
            {t("upload.dropActive")}
          </p>
        ) : null}
      </div>
      <FolderDialog
        contents={choosing?.contents ?? null}
        skipped={choosing?.skipped ?? []}
        onClose={() => {
          if (choosing) void letGoOfPick(choosing.handle);
          setChoosing(null);
        }}
        onConfirm={(skip) => {
          const handle = choosing?.handle;
          setChoosing(null);
          if (handle)
            backUpFolder(handle, skip).catch((error: unknown) => {
              toast.error(
                t("common.error", { error: error instanceof Error ? error.message : String(error) }),
              );
            });
        }}
      />
      <FreeSpaceDialog source={freeing} onClose={() => setFreeing(null)} />
      <TakeoutDialog open={takeout} onOpenChange={setTakeout} />
      <PhoneBackupDialog open={wholePhone} onOpenChange={setWholePhone} />
    </Screen>
  );
}

function PickRow({
  icon,
  tone,
  title,
  sub,
  onClick,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: string;
  sub?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/pick flex min-h-18 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors duration-(--motion-fast) outline-none hover:bg-muted/60 focus-visible:bg-muted active:bg-muted md:px-5"
    >
      <IconTile icon={icon} tone={tone} className="size-11" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-[0.9375rem] font-semibold md:text-sm">{title}</span>
        {sub ? (
          <span className="text-[0.8125rem] text-pretty text-muted-foreground md:text-xs">{sub}</span>
        ) : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4.5 shrink-0 text-muted-foreground transition-[translate] duration-(--motion-base) group-hover/pick:translate-x-0.5"
      />
    </button>
  );
}

function errorText(t: ReturnType<typeof useT>, error: string | null): string | null {
  if (!error) return null;
  const known = (
    ["file-missing", "permission", "vault-locked", "auth", "repick", "unreadable", "network"] as const
  ).find((e) => e === error);
  if (known) return t(`upload.err.${known}`);
  if (error.startsWith("flood:")) return t("upload.err.flood", { seconds: error.slice(6) });
  if (error === "stalled" || error === "timeout") return t("upload.err.stalled");
  return t("upload.err.generic", { error });
}

function QueueSection({
  queue,
  counts,
  lost,
  onRepick,
}: {
  queue: QueueItem[];
  counts: QueueOverview["counts"];
  lost: number;
  onRepick: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const engine = useUploadEngine();
  const active = new Map(engine.active.map((a) => [a.id, a]));
  const [clearing, setClearing] = useState(false);
  return (
    <>
      {lost ? (
        <div className="mb-6 flex flex-col gap-3 rounded-3xl bg-tone-3 p-4 pl-5 sm:flex-row sm:items-center">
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
        {...(counts.waiting && !inApp() ? { note: t("upload.keepOpen") } : {})}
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
              body={t("upload.clearAllBody", { count: counts.waiting + counts.failed + counts.finished })}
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
          <p className="px-5 py-5 text-sm text-muted-foreground">{t("upload.queueEmpty")}</p>
        ) : (
          <ul className="divide-y">
            {queue.map((q) => {
              const live = active.get(q.id);
              const working = q.state === "uploading" || q.state === "reading";
              const problem =
                q.state === "failed" ||
                q.error === "permission" ||
                (q.state === "queued" && q.error === "network")
                  ? errorText(t, q.error)
                  : null;
              const skipped = q.state === "skipped" && q.skipReason ? t(`upload.skip.${q.skipReason}`) : null;
              return (
                <li
                  key={q.id}
                  className="relative flex min-h-16 items-center gap-3 py-2.5 pr-2.5 pl-4 [contain-intrinsic-size:auto_64px] [content-visibility:auto] md:pl-5"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-[0.9375rem] font-medium md:text-sm">{q.name}</span>
                    <span
                      className={cn(
                        "text-[0.8125rem] text-pretty text-muted-foreground nums md:text-xs",
                        problem ? (q.error === "network" ? null : "text-destructive") : "truncate",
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
                      size={28}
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
                      onClick={() =>
                        confirm.ask({
                          title: t("upload.cancelTitle", { name: q.name }),
                          body: t("upload.cancelBody"),
                          confirmLabel: t("upload.cancelYes"),
                          destructive: true,
                          onConfirm: () => uploadEngine.cancel(q.id),
                        })
                      }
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
      {confirm.dialog}
    </>
  );
}
