"use client";

import { BookImage } from "lucide-react";
import { FileThumb } from "@/features/files";
import type { FileEntry } from "@/features/library";
import { cn } from "@/lib/utils";

/** An album's picture: its cover file, or a quiet icon while it is empty. */
export function AlbumCover({ cover, className }: { cover: FileEntry | null; className?: string }) {
  if (cover) return <FileThumb entry={cover} className={cn("rounded-xl", className)} />;
  return (
    <span className={cn("grid place-items-center rounded-xl bg-(image:--hero) text-primary", className)}>
      <BookImage aria-hidden="true" className="size-1/3 max-h-10 max-w-10" />
    </span>
  );
}
