"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useConfirm } from "@/components/app/confirm-dialog";
import { ProgressRing } from "@/components/app/progress-ring";
import type { Action } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { DialogTitle, FullScreenDialog } from "@/components/ui/dialog";
import { formatBytes, previewMode, type FileEntry } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { features } from "@/config";
import { fileBlob, forgetBlocks, missingOnTelegram, streamUrl } from "../file-io";
import { forgetMissing } from "../library-actions";
import { fetchAhead, lightPicture, pictureBlob, stopAhead } from "../opened";
import { isKept, isPhone } from "../opened-store";
import { FileThumb, KIND_ICONS, useDisplayName } from "./file-thumb";
import { useViewerGestures } from "./use-viewer-gestures";

const PREVIEW_LIMIT = 150 * 1024 * 1024;
const TEXT_LIMIT = 2 * 1024 * 1024;

type Loaded =
  | { kind: "idle" }
  | { kind: "loading"; percent: number }
  | { kind: "url"; url: string; mode: "image" | "video" | "audio" | "pdf" }
  | { kind: "text"; text: string }
  | { kind: "none"; pdf?: boolean }
  | { kind: "big" }
  | { kind: "error" };

/**
 * The address of a photo's light copy; null when there is none or none is
 * needed (the photo itself is on this device), undefined while it is looked for.
 */
function useLight(entry: FileEntry): string | null | undefined {
  const [wanted] = useState(
    () => ["image", "heic"].includes(previewMode(entry.name, entry.mime)) && !isKept(entry.id),
  );
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (!wanted) return;
    let made: string | null = null;
    let live = true;
    void lightPicture(entry)
      .catch(() => null)
      .then((blob) => {
        if (!live) return;
        made = blob ? URL.createObjectURL(blob) : null;
        setUrl(made);
      });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [entry, wanted]);
  return wanted ? url : null;
}

/**
 * `attempt`: tried again after a failure. `whole`: music that didn't play as a stream is downloaded first.
 * `wait`: not now; a light copy may be enough.
 */
function usePreview(
  entry: FileEntry,
  force: boolean,
  attempt: number,
  whole: boolean,
  wait: boolean,
): Loaded {
  const [state, setState] = useState<{ id: string; loaded: Loaded }>({ id: "", loaded: { kind: "idle" } });
  const mode = previewMode(entry.name, entry.mime);

  useEffect(() => {
    if (wait) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const set = (loaded: Loaded) => !controller.signal.aborted && setState({ id: entry.id, loaded });
    void (async () => {
      if (mode === "none") return set({ kind: "none" });
      // Android has no PDF viewer inside a page: an empty frame would be all there is, after the whole download.
      if (mode === "pdf" && !navigator.pdfViewerEnabled) return set({ kind: "none", pdf: true });
      if (mode === "video" || (mode === "audio" && features.media.streamAudio && !whole)) {
        const url = streamUrl(entry);
        if (url) return set({ kind: "url", url, mode });
      }
      if (entry.size > PREVIEW_LIMIT && !force) return set({ kind: "big" });
      if (mode === "text" && entry.size > TEXT_LIMIT) return set({ kind: "none" });
      set({ kind: "loading", percent: 0 });
      try {
        const picture = mode === "image" || mode === "heic";
        const blob = await (picture ? pictureBlob : fileBlob)(entry, {
          signal: controller.signal,
          onProgress: (done, total) =>
            set({ kind: "loading", percent: total ? Math.round((done / total) * 100) : 0 }),
        });
        if (mode === "text") return set({ kind: "text", text: await blob.text() });
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        set({ kind: "url", url: objectUrl, mode: mode === "heic" ? "image" : mode });
      } catch {
        set({ kind: "error" });
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry, mode, force, attempt, whole, wait]);

  return state.id === entry.id ? state.loaded : { kind: "idle" };
}

/**
 * One file over the whole window, with the rest of the list a swipe (or an
 * arrow key) away. `viewing` is the id of the open file, null when closed.
 */
export function FileViewer({
  items,
  viewing,
  onView,
  toolsFor,
  onDownload,
}: {
  items: readonly FileEntry[];
  viewing: string | null;
  onView: (id: string | null) => void;
  /** What can be done with a file (the same list as its menu). */
  toolsFor: (entry: FileEntry) => readonly Action[];
  onDownload: (entry: FileEntry) => void;
}) {
  const found = viewing === null ? -1 : items.findIndex((f) => f.id === viewing);
  // The open file was just deleted: its place is taken by the next one.
  const [place, setPlace] = useState(-1);
  const keep = viewing === null ? -1 : found === -1 ? place : found;
  if (keep !== place) setPlace(keep);
  const index = found === -1 ? Math.min(keep, items.length - 1) : found;
  const entry = items[index];
  // Stay on the last file while the viewer fades out.
  const [last, setLast] = useState<FileEntry>();
  if (entry && entry !== last) setLast(entry);
  const shown = entry ?? last;
  return (
    <FullScreenDialog open={entry !== undefined} onOpenChange={(open) => !open && onView(null)}>
      {shown ? (
        <Viewer
          entry={shown}
          prev={entry ? items[index - 1] : undefined}
          next={entry ? items[index + 1] : undefined}
          onView={onView}
          tools={toolsFor(shown)}
          onDownload={() => onDownload(shown)}
        />
      ) : null}
    </FullScreenDialog>
  );
}

function IconButton({
  icon: Icon,
  label,
  onClick,
  on = false,
  className,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  /** Filled in: a favourite. */
  on?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "grid size-11 place-items-center rounded-(--control-radius) text-scrim-foreground transition-colors duration-(--motion-fast) outline-none hover:bg-scrim-foreground/12 focus-visible:ring-2 focus-visible:ring-scrim-foreground active:bg-scrim-foreground/20 md:size-10 pointer-coarse:size-11",
        className,
      )}
    >
      <Icon aria-hidden="true" className={cn("size-5.5 md:size-5", on && "fill-highlight text-highlight")} />
    </button>
  );
}

function Viewer({
  entry,
  prev,
  next,
  onView,
  tools,
  onDownload,
}: {
  entry: FileEntry;
  prev: FileEntry | undefined;
  next: FileEntry | undefined;
  onView: (id: string | null) => void;
  tools: readonly Action[];
  onDownload: () => void;
}) {
  const t = useT();
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  const [bare, setBare] = useState(false);
  /** The photo that was zoomed into: its original is worth its download. */
  const [zoomed, setZoomed] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const image = ["image", "heic"].includes(previewMode(entry.name, entry.mime));

  const go = (target: FileEntry | undefined) => target && onView(target.id);
  const { zoomBy } = useViewerGestures(stage, track, picture, entry.id, {
    canPrev: prev !== undefined,
    canNext: next !== undefined,
    zoomable: image,
    onPrev: () => go(prev),
    onNext: () => go(next),
    onClose: () => onView(null),
    onTap: () => image && setBare((b) => !b),
    onZoom: () => setZoomed(entry.id),
  });

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // Typing in a field, or a dialog or menu on top of the viewer: the keys are not for the picture behind.
    const { target } = e;
    if (!(target instanceof Element) || !stage.current) return;
    if (!target.contains(stage.current) && !stage.current.contains(target)) return;
    if (target.closest("input, textarea, select, video, audio, [contenteditable]")) return;
    if (e.key === "ArrowLeft") go(prev);
    if (e.key === "ArrowRight") go(next);
    if (image && (e.key === "+" || e.key === "=")) zoomBy(1.5);
    if (image && e.key === "-") zoomBy(1 / 1.5);
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  // Closed: nothing more is fetched, and the video's pieces leave the memory.
  useEffect(
    () => () => {
      stopAhead();
      forgetBlocks();
    },
    [],
  );

  const buttons = tools.map((a) =>
    a.icon ? (
      <IconButton key={a.key} icon={a.icon} label={a.label} onClick={a.onSelect} on={a.checked ?? false} />
    ) : null,
  );
  const bar = cn(
    "absolute inset-x-0 z-10 flex items-center transition-opacity duration-(--motion-base)",
    bare && image && "pointer-events-none opacity-0",
  );
  const line = <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-scrim-foreground/20" />;

  return (
    <div
      ref={stage}
      className="relative size-full touch-none overflow-hidden text-scrim-foreground select-none [--bar:0px] md:[--bar:4.5rem]"
    >
      <div aria-hidden="true" className="absolute inset-0 bg-scrim opacity-[calc(1-var(--pulled,0)*0.9)]" />

      <div ref={track} className="absolute inset-0 will-change-transform">
        {prev ? <Neighbour key={prev.id} entry={prev} side="prev" /> : null}
        <div
          key={entry.id}
          ref={picture}
          className="absolute inset-x-0 top-(--bar) bottom-0 grid place-items-center"
        >
          <Preview
            entry={entry}
            name={name}
            next={next}
            zoomed={zoomed === entry.id}
            onDownload={onDownload}
          />
        </div>
        {next ? <Neighbour key={next.id} entry={next} side="next" /> : null}
      </div>

      <div
        className={cn(
          bar,
          "top-0 gap-2.5 bg-linear-to-b from-scrim/85 to-transparent px-3 pt-[calc(var(--safe-t)+0.5rem)] pb-6 md:h-18 md:bg-scrim md:bg-none md:px-5 md:py-0",
        )}
      >
        <IconButton
          icon={ChevronLeft}
          label={t("viewer.close")}
          onClick={() => onView(null)}
          className="bg-scrim/60 md:hidden"
        />
        <div className="min-w-0 flex-1 md:px-2">
          <DialogTitle className="truncate text-[0.9375rem] font-bold text-scrim-foreground">
            {name}
          </DialogTitle>
          <p className="truncate text-xs font-medium text-scrim-foreground/75 nums">
            {fmt.dateTime(entry.date)}, {formatBytes(entry.size)}
          </p>
        </div>
        <div className="hidden items-center gap-0.5 rounded-xl bg-scrim-foreground/10 p-1 md:flex">
          {image ? (
            <>
              <IconButton icon={ZoomOut} label={t("viewer.zoomOut")} onClick={() => zoomBy(1 / 1.5)} />
              <IconButton icon={ZoomIn} label={t("viewer.zoomIn")} onClick={() => zoomBy(1.5)} />
              {line}
            </>
          ) : null}
          {buttons}
          {line}
          <IconButton icon={X} label={t("viewer.close")} onClick={() => onView(null)} />
        </div>
      </div>

      {prev ? (
        <IconButton
          icon={ChevronLeft}
          label={t("viewer.prev")}
          onClick={() => go(prev)}
          className="absolute top-1/2 left-5 z-10 hidden -translate-y-1/2 bg-scrim/65 md:grid md:size-13 pointer-coarse:size-13"
        />
      ) : null}
      {next ? (
        <IconButton
          icon={ChevronRight}
          label={t("viewer.next")}
          onClick={() => go(next)}
          className="absolute top-1/2 right-5 z-10 hidden -translate-y-1/2 bg-scrim/65 md:grid md:size-13 pointer-coarse:size-13"
        />
      ) : null}

      <div
        className={cn(
          bar,
          "inset-x-4 bottom-[calc(var(--safe-b)+0.75rem)] mx-auto max-w-md justify-around rounded-2xl bg-bar p-1.5 shadow-(--shadow-overlay) md:hidden",
        )}
      >
        {buttons}
      </div>
    </div>
  );
}

/** What slides in from the side during a swipe: the small picture, already on this device. */
function Neighbour({ entry, side }: { entry: FileEntry; side: "prev" | "next" }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "absolute inset-x-0 top-(--bar) bottom-0 grid place-items-center md:pointer-fine:hidden",
        side === "prev" ? "-translate-x-[calc(100%+1rem)]" : "translate-x-[calc(100%+1rem)]",
      )}
    >
      <Placeholder entry={entry} />
    </div>
  );
}

/** The thumbnail at the size the full picture will have. */
function Placeholder({ entry }: { entry: FileEntry }) {
  if (entry.kind !== "photo" && entry.kind !== "video") {
    const Icon = KIND_ICONS[entry.kind];
    return <Icon className="size-16 text-scrim-foreground/50" />;
  }
  const ratio = String(entry.width && entry.height ? entry.width / entry.height : 1);
  return (
    <span
      className="block"
      style={{ width: `min(100vw, calc((100dvh - var(--bar)) * ${ratio}))`, aspectRatio: ratio }}
    >
      <FileThumb entry={entry} className="size-full" />
    </span>
  );
}

/** After a failed load: is the file gone from Telegram (deleted for good elsewhere)? */
function useGone(entry: FileEntry, failed: boolean): boolean {
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    if (!failed) return;
    let live = true;
    void missingOnTelegram(entry).then((missing) => {
      if (live && missing) setGone(entry.id);
    });
    return () => {
      live = false;
    };
  }, [entry, failed]);
  return gone === entry.id;
}

function Preview(props: {
  entry: FileEntry;
  name: string;
  next: FileEntry | undefined;
  zoomed: boolean;
  onDownload: () => void;
}) {
  const { name, next, zoomed, onDownload } = props;
  const t = useT();
  const confirm = useConfirm();
  // The first version of this file: marking it a favourite must not load the picture again.
  const [entry] = useState(props.entry);
  const [force, setForce] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [whole, setWhole] = useState(false);
  const light = useLight(entry);
  // On a phone's screen the light copy looks the same as the original, until it is zoomed.
  const enough = light === undefined || (light !== null && !zoomed && isPhone());
  const preview = usePreview(entry, force, attempt, whole, enough);
  const loaded: Loaded = playFailed ? { kind: "error" } : preview;
  const gone = useGone(entry, loaded.kind === "error");
  // This one is on screen: time to fetch the next.
  const sharp = loaded.kind === "url" && loaded.mode === "image";
  const ready = sharp || (light !== null && light !== undefined && enough);
  const nextId = next?.id;
  const getNext = useEffectEvent(() => {
    if (next) void fetchAhead(next);
  });
  useEffect(() => {
    if (ready && nextId) getNext();
  }, [ready, nextId]);
  const Icon = KIND_ICONS[entry.kind];
  const inset = "size-full pt-[calc(var(--safe-t)+3.25rem)] pb-[calc(var(--safe-b)+3.25rem)] md:py-0";

  if (sharp || light) {
    const picture = sharp ? loaded.url : null;
    return (
      <>
        <span className="absolute inset-0 grid place-items-center">
          <Placeholder entry={entry} />
        </span>
        {/* The light copy stays under the original, so nothing flickers when that arrives. */}
        {[light, picture].map((url, i) =>
          url ? (
            // eslint-disable-next-line @next/next/no-img-element -- a blob: URL decoded in the browser
            <img
              key={i === 0 ? "light" : "original"}
              src={url}
              alt={i === 0 && picture ? "" : name}
              draggable={false}
              className="absolute inset-0 size-full appear object-contain"
            />
          ) : null,
        )}
        {light && loaded.kind === "loading" ? (
          <span
            role="status"
            className="absolute right-4 bottom-[calc(var(--safe-b)+5.5rem)] rounded-full bg-scrim/60 p-1.5 md:bottom-4"
          >
            <ProgressRing value={loaded.percent ? loaded.percent / 100 : null} size={22} stroke={2.5} />
            <span className="sr-only">{t("viewer.loading", { percent: loaded.percent })}</span>
          </span>
        ) : null}
      </>
    );
  }
  if (loaded.kind === "url") {
    if (loaded.mode === "video")
      return (
        <video
          src={loaded.url}
          controls
          autoPlay
          playsInline
          onError={() => setPlayFailed(true)}
          className="max-h-[calc(100dvh-var(--bar))] max-w-full"
        />
      );
    if (loaded.mode === "audio") {
      return (
        <div className="grid w-full max-w-md justify-items-center gap-8 px-6">
          <Icon aria-hidden="true" className="size-16 text-scrim-foreground/60" />
          <audio
            src={loaded.url}
            controls
            autoPlay
            onError={() => (whole ? setPlayFailed(true) : setWhole(true))}
            className="w-full"
          />
        </div>
      );
    }
    return (
      <div className={inset}>
        <iframe src={loaded.url} title={name} className="size-full bg-scrim-foreground" />
      </div>
    );
  }
  if (loaded.kind === "text") {
    return (
      <div className={inset}>
        <pre
          tabIndex={0}
          className="size-full touch-auto overflow-auto bg-background p-4 font-mono text-sm whitespace-pre-wrap text-foreground select-text md:px-8"
        >
          {loaded.text}
        </pre>
      </div>
    );
  }
  if (loaded.kind === "loading" || loaded.kind === "idle") {
    const percent = loaded.kind === "loading" ? loaded.percent : 0;
    return (
      <div role="status" className="grid place-items-center">
        <span className="col-start-1 row-start-1">
          <Placeholder entry={entry} />
        </span>
        <span className="z-1 col-start-1 row-start-1 grid place-items-center rounded-full bg-scrim/60 p-2">
          <ProgressRing value={percent ? percent / 100 : null} size={36} stroke={3} />
          <span className="sr-only">{t("viewer.loading", { percent })}</span>
        </span>
      </div>
    );
  }
  return (
    <div className="grid max-w-sm justify-items-center gap-4 px-6 text-center">
      {confirm.dialog}
      <Icon aria-hidden="true" className="size-14 text-scrim-foreground/60" />
      <p className="text-sm text-pretty text-scrim-foreground/80">
        {gone
          ? t("viewer.gone")
          : loaded.kind === "big"
            ? t("viewer.tooBig", { size: formatBytes(entry.size) })
            : loaded.kind === "error"
              ? t("viewer.failed")
              : t(loaded.kind === "none" && loaded.pdf ? "viewer.pdfElsewhere" : "viewer.noPreview")}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {gone ? (
          <Button
            variant="destructive"
            onClick={() =>
              confirm.ask({
                title: t("files.forgetMissingTitle"),
                body: t("files.forgetMissingBody", { name }),
                confirmLabel: t("files.forgetMissing"),
                destructive: true,
                onConfirm: async () => {
                  await forgetMissing([entry.id]);
                  toast.success(t("files.forgotMissing"));
                },
              })
            }
          >
            {t("files.forgetMissing")}
          </Button>
        ) : (
          <Button onClick={onDownload}>
            <Download aria-hidden="true" />
            {t("files.download")}
          </Button>
        )}
        {loaded.kind === "error" && !gone ? (
          <Button
            variant="ghost"
            onClick={() => {
              setPlayFailed(false);
              setAttempt((n) => n + 1);
            }}
            className="hover:bg-scrim-foreground/12 hover:text-scrim-foreground"
          >
            <RotateCcw aria-hidden="true" />
            {t("viewer.retry")}
          </Button>
        ) : null}
        {loaded.kind === "big" ? (
          <Button
            variant="ghost"
            onClick={() => setForce(true)}
            className="hover:bg-scrim-foreground/12 hover:text-scrim-foreground"
          >
            {t("viewer.loadAnyway")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
