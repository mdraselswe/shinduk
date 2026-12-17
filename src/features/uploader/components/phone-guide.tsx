"use client";

import { ChevronDown, Lightbulb } from "lucide-react";
import { useT } from "@/i18n/client";
import type { PhonePlatform } from "../platform";

const STEPS = {
  ios: [
    "upload.guide.ios1",
    "upload.guide.ios2",
    "upload.guide.ios3",
    "upload.guide.again",
    "upload.guide.open",
  ],
  android: [
    "upload.guide.android1",
    "upload.guide.android2",
    "upload.guide.android3",
    "upload.guide.again",
    "upload.guide.open",
  ],
} as const;

/** How to back up a whole phone gallery at once, for the phone in hand. */
export function PhoneGuide({ platform }: { platform: Exclude<PhonePlatform, "other"> }) {
  const t = useT();
  return (
    <details className="group overflow-hidden rounded-xl border bg-card text-sm">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 text-[0.9375rem] font-medium outline-none hover:bg-muted/60 focus-visible:bg-muted md:text-sm [&::-webkit-details-marker]:hidden">
        <Lightbulb aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        <span className="flex-1 text-pretty">
          {t(platform === "ios" ? "upload.guide.iosTitle" : "upload.guide.androidTitle")}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <ol className="grid list-decimal gap-2.5 border-t py-4 pr-4 pl-9 text-pretty text-muted-foreground">
        {STEPS[platform].map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ol>
    </details>
  );
}
