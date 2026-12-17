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
import { useEffect, useRef, useState } from "react";
import type { FileEntry, FileKind } from "@/features/library";
import { decryptName } from "@/features/vault";
import { cn } from "@/lib/utils";
import { thumbnailUrl } from "../file-io";

export const KIND_ICONS: Record<FileKind, LucideIcon> = {
  photo: ImageIcon,
  video: FileVideo,
  audio: FileAudio,
  document: FileText,
  archive: FileArchive,
  other: FileIcon,
};

function useInView<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** Square thumbnail (photos/videos) or a kind icon, loaded when it scrolls near. */
export function FileThumb({
  entry,
  className,
  iconClassName,
}: {
  entry: FileEntry;
  className?: string;
  iconClassName?: string;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [url, setUrl] = useState<string | null>(null);
  const media = entry.kind === "photo" || entry.kind === "video";
  useEffect(() => {
    if (!inView || !media) return;
    let live = true;
    void thumbnailUrl(entry).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [inView, media, entry]);
  const Icon = entry.vault ? LockKeyhole : KIND_ICONS[entry.kind];
  return (
    <div
      ref={ref}
      className={cn("relative grid place-items-center overflow-hidden bg-muted", className)}
      // The photo's own colour while its thumbnail loads, so the grid never looks empty.
      style={entry.tint && !url ? { backgroundColor: entry.tint } : undefined}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URLs from IndexedDB; next/image can't optimise them
        <img
          src={url}
          alt=""
          draggable={false}
          decoding="async"
          className="size-full animate-in object-cover duration-(--motion-fast) fade-in motion-reduce:animate-none"
        />
      ) : entry.tint ? null : (
        <Icon aria-hidden="true" className={cn("size-7 text-muted-foreground", iconClassName)} />
      )}
      {entry.kind === "video" && url ? (
        <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-full bg-scrim/60 px-1.5 py-0.5 text-[0.65rem] font-medium text-scrim-foreground">
          <Play aria-hidden="true" className="size-3 fill-current" />
          {entry.duration ? formatDuration(entry.duration) : null}
        </span>
      ) : null}
    </div>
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
