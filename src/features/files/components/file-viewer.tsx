"use client";

import { ChevronLeft, ChevronRight, Download, Info, Share2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { ProgressRing } from "@/components/app/progress-ring";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatBytes, previewMode, type FileEntry } from "@/features/library";
import { useFormatter, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { fileBlob, streamUrl } from "../file-io";
import { KIND_ICONS, useDisplayName } from "./file-thumb";

const PREVIEW_LIMIT = 150 * 1024 * 1024;
const TEXT_LIMIT = 2 * 1024 * 1024;

type Loaded =
  | { kind: "idle" }
  | { kind: "loading"; percent: number }
  | { kind: "url"; url: string; mode: "image" | "video" | "audio" | "pdf" }
  | { kind: "text"; text: string }
  | { kind: "none" }
  | { kind: "big" }
  | { kind: "error" };

function usePreview(entry: FileEntry, force: boolean): Loaded {
  const [state, setState] = useState<{ id: string; loaded: Loaded }>({ id: "", loaded: { kind: "idle" } });
  const mode = previewMode(entry.name, entry.mime);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const set = (loaded: Loaded) => !controller.signal.aborted && setState({ id: entry.id, loaded });
    void (async () => {
      if (mode === "none") return set({ kind: "none" });
      if (mode === "video") {
        const url = streamUrl(entry);
        if (url) return set({ kind: "url", url, mode: "video" });
      }
      if (entry.size > PREVIEW_LIMIT && !force) return set({ kind: "big" });
      if (mode === "text" && entry.size > TEXT_LIMIT) return set({ kind: "none" });
      set({ kind: "loading", percent: 0 });
      try {
        let blob = await fileBlob(entry, {
          signal: controller.signal,
          onProgress: (done, total) =>
            set({ kind: "loading", percent: total ? Math.round((done / total) * 100) : 0 }),
        });
        if (mode === "text") return set({ kind: "text", text: await blob.text() });
        if (mode === "heic") {
          const { heicTo } = await import("heic-to");
          blob = await heicTo({ blob, type: "image/jpeg", quality: 0.9 });
        }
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
  }, [entry, mode, force]);

  return state.id === entry.id ? state.loaded : { kind: "idle" };
}

export interface ViewerActions {
  onDownload: (entry: FileEntry) => void;
  onShare: (entry: FileEntry) => void;
  onInfo: (entry: FileEntry) => void;
}

/** Full-screen preview with previous/next, for one list of files. */
export function FileViewer({
  items,
  index,
  onIndexChange,
  onClose,
  actions,
}: {
  items: readonly FileEntry[];
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  actions: ViewerActions;
}) {
  const entry = index === null ? undefined : items[index];
  return (
    <Dialog open={entry !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 rounded-none bg-scrim/95 p-0 text-scrim-foreground ring-0 sm:max-w-none"
      >
        {entry && index !== null ? (
          <ViewerBody
            key={entry.id}
            entry={entry}
            hasPrev={index > 0}
            hasNext={index < items.length - 1}
            onPrev={() => onIndexChange(index - 1)}
            onNext={() => onIndexChange(index + 1)}
            onClose={onClose}
            actions={actions}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ViewerBody({
  entry,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  actions,
}: {
  entry: FileEntry;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  actions: ViewerActions;
}) {
  const t = useT();
  const fmt = useFormatter();
  const name = useDisplayName(entry);
  const [force, setForce] = useState(false);
  const [zoom, setZoom] = useState(1);
  const loaded = usePreview(entry, force);
  const Icon = KIND_ICONS[entry.kind];

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" && hasPrev) onPrev();
    if (e.key === "ArrowRight" && hasNext) onNext();
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const bar =
    "flex items-center gap-1 text-scrim-foreground [&_button]:text-scrim-foreground [&_button:hover]:bg-scrim-foreground/10";
  return (
    <>
      <div className={cn(bar, "justify-between px-3 py-2")}>
        <div className="min-w-0">
          <DialogTitle className="truncate text-sm font-medium text-scrim-foreground">{name}</DialogTitle>
          <p className="text-xs text-scrim-foreground/60">
            {formatBytes(entry.size)} · {fmt.date(entry.date, { dateStyle: "medium" })}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {loaded.kind === "url" && loaded.mode === "image" ? (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("viewer.zoomOut")}
                onClick={() => setZoom((z) => Math.max(1, z / 1.5))}
              >
                <ZoomOut aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("viewer.zoomIn")}
                onClick={() => setZoom((z) => Math.min(6, z * 1.5))}
              >
                <ZoomIn aria-hidden="true" />
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("files.info")}
            onClick={() => actions.onInfo(entry)}
          >
            <Info aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("files.share")}
            onClick={() => actions.onShare(entry)}
          >
            <Share2 aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("files.download")}
            onClick={() => actions.onDownload(entry)}
          >
            <Download aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" aria-label={t("viewer.close")} onClick={onClose}>
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="relative grid min-h-0 flex-1 place-items-center overflow-auto">
        {loaded.kind === "url" && loaded.mode === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- a blob: URL decoded in the browser
          <img
            src={loaded.url}
            alt={name}
            className="max-h-full max-w-full object-contain transition-transform duration-(--motion-base) ease-(--ease-out)"
            style={{ transform: `scale(${String(zoom)})` }}
            onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.5))}
          />
        ) : loaded.kind === "url" && loaded.mode === "video" ? (
          <video src={loaded.url} controls autoPlay playsInline className="max-h-full max-w-full" />
        ) : loaded.kind === "url" && loaded.mode === "audio" ? (
          <div className="grid justify-items-center gap-6">
            <Icon aria-hidden="true" className="size-20 text-scrim-foreground/70" />
            <audio src={loaded.url} controls autoPlay />
          </div>
        ) : loaded.kind === "url" && loaded.mode === "pdf" ? (
          <iframe src={loaded.url} title={name} className="size-full bg-scrim-foreground" />
        ) : loaded.kind === "text" ? (
          <pre className="size-full overflow-auto bg-background p-4 font-mono text-sm whitespace-pre-wrap text-foreground">
            {loaded.text}
          </pre>
        ) : loaded.kind === "loading" || loaded.kind === "idle" ? (
          <div role="status" className="grid justify-items-center gap-3 text-scrim-foreground/80">
            <ProgressRing
              value={loaded.kind === "loading" ? loaded.percent / 100 : null}
              size={48}
              stroke={4}
            />
            <span className="text-sm tabular-nums">
              {t("viewer.loading", { percent: loaded.kind === "loading" ? loaded.percent : 0 })}
            </span>
          </div>
        ) : (
          <div className="grid max-w-sm justify-items-center gap-4 px-6 text-center text-scrim-foreground/80">
            <Icon aria-hidden="true" className="size-16" />
            <p>
              {loaded.kind === "big"
                ? t("viewer.tooBig", { size: formatBytes(entry.size) })
                : loaded.kind === "error"
                  ? t("viewer.failed")
                  : t("viewer.noPreview")}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {loaded.kind === "big" ? (
                <Button variant="secondary" onClick={() => setForce(true)}>
                  {t("viewer.loadAnyway")}
                </Button>
              ) : null}
              <Button onClick={() => actions.onDownload(entry)}>
                <Download aria-hidden="true" />
                {t("files.download")}
              </Button>
            </div>
          </div>
        )}

        {hasPrev ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={t("viewer.prev")}
            onClick={onPrev}
            className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-scrim/50 text-scrim-foreground hover:bg-scrim/70"
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
        ) : null}
        {hasNext ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={t("viewer.next")}
            onClick={onNext}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-scrim/50 text-scrim-foreground hover:bg-scrim/70"
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </>
  );
}
