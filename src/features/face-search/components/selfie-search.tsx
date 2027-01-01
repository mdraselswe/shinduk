"use client";

import { Camera, ImageUp, Loader2, ScanFace, X } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";
import { faceFinder, type FaceFinder } from "@/lib/faces/client";
import type { FaceIndex } from "../face-index";
import { searchIndex, type FaceMatches } from "../search";

type State = "idle" | "working" | "noFace" | "failed";

/**
 * "Find my photos" on a public link: a selfie is read on this device and
 * compared with the faces of the link's photos. The selfie is never sent.
 */
export function SelfieSearch({
  loadIndex,
  matches,
  withMaybe,
  onMatches,
  onWithMaybe,
}: {
  /** The link's faces, decrypted; null when they can't be had. */
  loadIndex: () => Promise<FaceIndex | null>;
  matches: FaceMatches | null;
  withMaybe: boolean;
  onMatches: (matches: FaceMatches | null) => void;
  onWithMaybe: (on: boolean) => void;
}) {
  const t = useT();
  const [state, setState] = useState<State>("idle");
  const camera = useRef<HTMLInputElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const finder = useRef<FaceFinder | null>(null);
  useEffect(() => () => finder.current?.stop(), []);

  const search = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const selfie = input.files?.[0];
    input.value = "";
    if (!selfie) return;
    setState("working");
    try {
      finder.current ??= faceFinder("shinduk-selfie");
      const [found, index] = await Promise.all([finder.current.find(selfie, { far: true }), loadIndex()]);
      finder.current.stop("done");
      // The biggest face is the person who took it.
      const me = [...found].sort((a, b) => b.box[2] - a.box[2])[0];
      if (!index) return setState("failed");
      if (!me) return setState("noFace");
      onMatches(searchIndex(index, me.embedding));
      setState("idle");
    } catch (error) {
      console.warn("Selfie search:", error);
      finder.current?.stop("failed");
      setState("failed");
    }
  };

  const count = matches ? matches.sure.length + (withMaybe ? matches.maybe.length : 0) : 0;
  return (
    <section
      aria-labelledby="selfie-title"
      className="grid gap-3 rounded-(--card-radius) bg-card p-4 shadow-(--shadow-card)"
    >
      <h2 id="selfie-title" className="flex items-center gap-2 text-lg font-bold">
        <ScanFace aria-hidden="true" className="size-5 text-primary" />
        {t("faceSearch.title")}
      </h2>
      <p className="text-[0.9375rem] text-pretty text-muted-foreground md:text-sm">{t("faceSearch.intro")}</p>
      <input ref={camera} type="file" accept="image/*" capture="user" hidden onChange={search} />
      <input ref={picture} type="file" accept="image/*" hidden onChange={search} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={state === "working"} onClick={() => camera.current?.click()}>
          {state === "working" ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Camera aria-hidden="true" />
          )}
          {t("faceSearch.selfie")}
        </Button>
        <Button variant="outline" disabled={state === "working"} onClick={() => picture.current?.click()}>
          <ImageUp aria-hidden="true" />
          {t("faceSearch.choose")}
        </Button>
        {matches ? (
          <Button variant="ghost" onClick={() => onMatches(null)}>
            <X aria-hidden="true" />
            {t("faceSearch.all")}
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-sm empty:hidden">
        {state === "working"
          ? t("faceSearch.working")
          : state === "noFace"
            ? t("faceSearch.noFace")
            : state === "failed"
              ? t("faceSearch.failed")
              : matches
                ? count > 0
                  ? t("faceSearch.found", { count })
                  : t("faceSearch.none")
                : ""}
      </p>
      {matches && matches.maybe.length > 0 ? (
        <Label className="flex min-h-9 items-center gap-2 font-normal">
          <Checkbox checked={withMaybe} onCheckedChange={(on) => onWithMaybe(on)} />
          {t("faceSearch.maybe", { count: matches.maybe.length })}
        </Label>
      ) : null}
    </section>
  );
}
