"use client";

import {
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  LockKeyhole,
  Play,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { FileEntry, FileKind } from "@/features/library";
import { decryptName } from "@/features/vault";
import { cn } from "@/lib/utils";
import { loadedThumbnail, thumbnailUrl } from "../file-io";

export const KIND_ICONS: Record<FileKind, LucideIcon> = {
  photo: ImageIcon,
  video: FileVideo,
  audio: FileAudio,
  document: FileText,
  archive: FileArchive,
  other: FileIcon,
};

/** A tile that only flies past doesn't ask for its picture. */
const SETTLE_MS = 90;
/** A picture that didn't come (weak connection) is asked for again: first after this, then less often. */
const AGAIN_MS = 5000;
const AGAIN_MAX_MS = 60_000;

/** The picture of a photo or video once the tile is on (or near) the screen. */
function useThumbnail(
  entry: FileEntry,
  ref: React.RefObject<HTMLElement | null>,
  media: boolean,
  near: boolean,
) {
  const { id } = entry;
  const [url, setUrl] = useState<{ id: string; src: string; fade: boolean } | null>(() => {
    const src = media ? loadedThumbnail(id) : null;
    return src ? { id, src, fade: false } : null;
  });
  const load = useEffectEvent(async () => {
    const src = await thumbnailUrl(entry).catch(() => undefined);
    if (src === undefined) return "failed" as const;
    return src ? { id, src, fade: true } : null;
  });
  const have = url?.id === id;
  useEffect(() => {
    const el = ref.current;
    if (!el || !media || have) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = AGAIN_MS;
    const start = () =>
      void load().then((next) => {
        if (!live) return;
        if (next !== "failed") return setUrl(next);
        timer = setTimeout(start, wait);
        wait = Math.min(wait * 2, AGAIN_MAX_MS);
      });
    if (near) {
      timer = setTimeout(start, SETTLE_MS);
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        clearTimeout(timer);
        if (!entries.some((e) => e.isIntersecting)) return;
        timer = setTimeout(() => {
          io.disconnect();
          start();
        }, SETTLE_MS);
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => {
      live = false;
      clearTimeout(timer);
      io.disconnect();
    };
  }, [ref, media, have, id, near]);
  return have ? url : null;
}

/** Square thumbnail (photos/videos) or a kind icon, loaded when it scrolls near. */
export function FileThumb({
  entry,
  near = false,
  className,
  iconClassName,
}: {
  entry: FileEntry;
  /** The list around it only draws what is near the screen, so there is nothing to watch for. */
  near?: boolean;
  className?: string;
  iconClassName?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const media = entry.kind === "photo" || entry.kind === "video";
  const thumb = useThumbnail(entry, ref, media, near);
  const Icon = entry.vault ? LockKeyhole : KIND_ICONS[entry.kind];
  return (
    <span
      ref={ref}
      className={cn("relative grid place-items-center overflow-hidden bg-muted", className)}
      // The photo's own colour while its thumbnail loads, so the grid never looks empty.
      style={entry.tint ? { backgroundColor: entry.tint } : undefined}
    >
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URLs from IndexedDB; next/image can't optimise them
        <img
          src={thumb.src}
          alt=""
          draggable={false}
          decoding="async"
          className={cn("size-full object-cover", thumb.fade && "appear")}
        />
      ) : entry.tint ? null : (
        <Icon aria-hidden="true" className={cn("size-7 text-muted-foreground", iconClassName)} />
      )}
    </span>
  );
}

/** Play mark and length in the corner of a video tile. */
export function VideoMark({ entry }: { entry: FileEntry }) {
  if (entry.kind !== "video") return null;
  return (
    <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-scrim/70 px-2 py-0.5 text-[0.6875rem] leading-4 font-semibold text-scrim-foreground nums">
      <Play aria-hidden="true" className="size-2.5 fill-current" />
      {entry.duration ? formatDuration(entry.duration) : null}
    </span>
  );
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${String(h)}:${pad(m)}:${pad(s)}` : `${String(m)}:${pad(s)}`;
}

/** The name to show: vault names are stored encrypted. */
export function useDisplayName(entry: Pick<FileEntry, "name" | "vault">): string {
  const [name, setName] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => {
    if (!entry.vault) return;
    let live = true;
    void decryptName(entry.name).then((to) => live && setName({ from: entry.name, to }));
    return () => {
      live = false;
    };
  }, [entry.name, entry.vault]);
  if (!entry.vault) return entry.name;
  return name?.from === entry.name ? name.to : "…";
}

export async function displayNameOf(entry: Pick<FileEntry, "name" | "vault">): Promise<string> {
  return entry.vault ? decryptName(entry.name) : entry.name;
}
