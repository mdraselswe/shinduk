"use client";

import { ChevronLeft, ChevronRight, Download, Loader2, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogTitle, FullScreenDialog } from "@/components/ui/dialog";
import { formatBytes, previewMode } from "@/features/library";
import { useT } from "@/i18n/client";
import type { BrowserFile } from "./drop-browser";

/** Bigger files are only downloaded: a preview holds the whole file in memory. */
const PREVIEW_LIMIT = 150 * 1024 * 1024;
const TEXT_LIMIT = 2 * 1024 * 1024;
const SWIPE = 60;

type Loaded =
  | { kind: "loading" }
  | { kind: "url"; url: string; mode: "image" | "video" | "audio" | "pdf" }
  | { kind: "text"; text: string }
  | { kind: "none"; pdf?: boolean }
  | { kind: "big" }
  | { kind: "error" };

function Preview({ file, load }: { file: BrowserFile; load: (signal: AbortSignal) => Promise<Blob> }) {
  const t = useT();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const read = useEffectEvent((signal: AbortSignal) => load(signal));
  const mode = previewMode(file.name, file.type);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    const set = (next: Loaded) => !controller.signal.aborted && setLoaded(next);
    void (async () => {
      if (mode === "none" || (mode === "text" && file.size > TEXT_LIMIT)) return set({ kind: "none" });
      // Android has no PDF viewer inside a page.
      if (mode === "pdf" && !navigator.pdfViewerEnabled) return set({ kind: "none", pdf: true });
      if (file.size > PREVIEW_LIMIT) return set({ kind: "big" });
      try {
        let blob = await read(controller.signal);
        if (mode === "text") return set({ kind: "text", text: await blob.text() });
        if (mode === "heic") {
          const { heicTo } = await import("heic-to");
          blob = await heicTo({ blob, type: "image/jpeg", quality: 0.9 });
        }
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        set({ kind: "url", url, mode: mode === "heic" ? "image" : mode });
      } catch {
        set({ kind: "error" });
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.id, file.size, mode]);

  if (loaded.kind === "loading")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-5 animate-spin" />
        {t("app.loading")}
      </p>
    );
  if (loaded.kind === "text")
    return (
      <pre className="size-full overflow-auto rounded-(--card-radius) bg-muted p-4 text-left text-xs whitespace-pre-wrap">
        {loaded.text}
      </pre>
    );
  if (loaded.kind !== "url")
    return (
      <p className="max-w-sm text-center text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">
        {loaded.kind === "big"
          ? t("viewer.tooBig", { size: formatBytes(file.size) })
          : t(
              loaded.kind === "error"
                ? "viewer.failed"
                : loaded.pdf
                  ? "viewer.pdfElsewhere"
                  : "viewer.noPreview",
            )}
      </p>
    );
  if (loaded.mode === "image")
    // eslint-disable-next-line @next/next/no-img-element -- blob: URLs made in the browser; next/image can't optimise them
    return <img src={loaded.url} alt={file.name} className="max-h-full max-w-full object-contain" />;
  if (loaded.mode === "video")
    return <video src={loaded.url} controls playsInline autoPlay className="max-h-full max-w-full" />;
  if (loaded.mode === "audio")
    return <audio src={loaded.url} controls autoPlay className="w-full max-w-md" />;
  return <iframe src={loaded.url} title={file.name} className="size-full rounded-(--card-radius) bg-card" />;
}

/** One file over the whole window; arrows, keys and swipes move through the list. */
export function DropViewer({
  files,
  viewing,
  onView,
  load,
  onDownload,
}: {
  files: readonly BrowserFile[];
  viewing: string | null;
  onView: (id: string | null) => void;
  load: (file: BrowserFile, signal: AbortSignal) => Promise<Blob>;
  onDownload: (file: BrowserFile) => void;
}) {
  const t = useT();
  const index = files.findIndex((f) => f.id === viewing);
  const file = files[index];
  const startX = useRef<number | null>(null);
  const step = (by: number) => {
    const next = files[index + by];
    if (next) onView(next.id);
  };

  return (
    <FullScreenDialog
      open={file !== undefined}
      onOpenChange={(open) => !open && onView(null)}
      className="flex flex-col bg-background"
    >
      {file ? (
        <div
          className="flex min-h-0 flex-1 flex-col"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") step(-1);
            if (e.key === "ArrowRight") step(1);
          }}
        >
          <header className="flex items-center gap-2 border-b border-border px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <Button variant="ghost" size="icon" aria-label={t("viewer.close")} onClick={() => onView(null)}>
              <X aria-hidden="true" />
            </Button>
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-[0.9375rem] font-semibold md:text-sm">
                {file.name}
              </DialogTitle>
              <p className="truncate text-xs text-muted-foreground nums">
                {[formatBytes(file.size), file.from].filter(Boolean).join(" · ")}
              </p>
            </div>
            <Button onClick={() => onDownload(file)}>
              <Download aria-hidden="true" />
              {t("files.download")}
            </Button>
          </header>
          <div
            className="relative grid min-h-0 flex-1 place-items-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            onTouchStart={(e) => {
              startX.current = e.touches.length === 1 ? (e.touches[0]?.clientX ?? null) : null;
            }}
            onTouchEnd={(e) => {
              const from = startX.current;
              const to = e.changedTouches[0]?.clientX;
              startX.current = null;
              if (from === null || to === undefined || Math.abs(to - from) < SWIPE) return;
              step(to < from ? 1 : -1);
            }}
          >
            <Preview key={file.id} file={file} load={(signal) => load(file, signal)} />
            {index > 0 ? (
              <Button
                variant="outline"
                size="icon"
                className="absolute top-1/2 left-2 -translate-y-1/2 bg-background/85"
                aria-label={t("viewer.prev")}
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
            ) : null}
            {index < files.length - 1 ? (
              <Button
                variant="outline"
                size="icon"
                className="absolute top-1/2 right-2 -translate-y-1/2 bg-background/85"
                aria-label={t("viewer.next")}
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </FullScreenDialog>
  );
}
