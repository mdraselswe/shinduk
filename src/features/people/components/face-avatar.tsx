"use client";

import { UserRound } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { libraryDb, type FaceEntry } from "@/features/library";
import { cn } from "@/lib/utils";

/**
 * A face is shown from its photo's thumbnail, zoomed in on the face with CSS:
 * no picture is drawn on a canvas (that came out black on iPhones).
 */

interface Picture {
  url: string;
  width: number;
  height: number;
}

/** The latest loaded thumbnails, one per photo, so lists don't flicker. */
const pictures = new Map<string, Promise<Picture | null>>();
const PICTURES_MAX = 300;

function pictureFor(fileId: string): Promise<Picture | null> {
  let job = pictures.get(fileId);
  if (!job) {
    job = libraryDb()
      .thumbs.get(fileId)
      .then(
        (row) =>
          new Promise<Picture | null>((resolve) => {
            if (!row) return resolve(null);
            const url = URL.createObjectURL(row.blob);
            const img = new Image();
            img.onload = () => resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
            img.onerror = () => resolve(null);
            img.src = url;
          }),
      )
      .catch(() => null);
    job.then(
      (p) => p ?? pictures.delete(fileId),
      () => pictures.delete(fileId),
    );
    pictures.set(fileId, job);
    const oldest = pictures.entries().next();
    if (pictures.size > PICTURES_MAX && !oldest.done) {
      const [id, old] = oldest.value;
      pictures.delete(id);
      // One already on screen stays there: the browser has read it.
      void old.then((p) => p && URL.revokeObjectURL(p.url));
    }
  }
  return job;
}

/** Where the photo goes inside the round frame so the face fills it (a little room around it). */
export function faceFrame(picture: { width: number; height: number }, box: readonly number[]): CSSProperties {
  const [x = 0, y = 0, w = 1, h = 1] = box;
  const { width: W, height: H } = picture;
  const side = Math.min(Math.max(w * W, h * H) * 1.5, W, H);
  const cx = (x + w / 2) * W;
  const cy = (y + h / 2) * H;
  const left = Math.min(Math.max(cx - side / 2, 0), W - side);
  const top = Math.min(Math.max(cy - side / 2, 0), H - side);
  const pct = (n: number) => `${String((n / side) * 100)}%`;
  return { width: pct(W), height: pct(H), left: pct(-left), top: pct(-top), maxWidth: "none" };
}

/** A round picture of someone's face (or a plain icon while there is none). */
export function FaceAvatar({ face, className }: { face: FaceEntry | null; className?: string }) {
  const fileId = face?.fileId ?? null;
  const [shown, setShown] = useState<{ fileId: string; picture: Picture } | null>(null);
  useEffect(() => {
    if (!fileId) return;
    let live = true;
    void pictureFor(fileId).then((picture) => {
      if (live && picture) setShown({ fileId, picture });
    });
    return () => {
      live = false;
    };
  }, [fileId]);
  const picture = face && shown?.fileId === face.fileId ? shown.picture : null;
  return (
    <span className={cn("relative block overflow-hidden rounded-full bg-muted", className)}>
      {picture && face ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URLs from IndexedDB; next/image can't optimise them
        <img
          src={picture.url}
          alt=""
          draggable={false}
          className="absolute"
          style={faceFrame(picture, face.box)}
        />
      ) : (
        <UserRound aria-hidden="true" className="absolute inset-0 m-auto size-1/2 text-muted-foreground" />
      )}
    </span>
  );
}
