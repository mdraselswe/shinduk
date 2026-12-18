"use client";

import { UserRound } from "lucide-react";
import type { FaceEntry } from "@/features/library";
import { useMounted } from "@/hooks/use-mounted";
import { cn } from "@/lib/utils";

/** One blob: URL per face picture, kept while the app is open, so lists don't flicker. */
const urls = new Map<string, string>();

function urlFor(face: FaceEntry): string {
  let url = urls.get(face.id);
  if (!url) {
    url = URL.createObjectURL(face.crop);
    urls.set(face.id, url);
  }
  return url;
}

/** A round picture of someone's face (or a plain icon while there is none). */
export function FaceAvatar({ face, className }: { face: FaceEntry | null; className?: string }) {
  // Blob URLs exist only in the browser: none in the server HTML.
  const mounted = useMounted();
  const url = mounted && face ? urlFor(face) : null;
  return (
    <span className={cn("relative block overflow-hidden rounded-full bg-muted", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URLs from IndexedDB; next/image can't optimise them
        <img src={url} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        <UserRound aria-hidden="true" className="absolute inset-0 m-auto size-1/2 text-muted-foreground" />
      )}
    </span>
  );
}
