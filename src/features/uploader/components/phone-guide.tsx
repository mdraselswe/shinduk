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
    <details className="group rounded-xl border bg-card text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <Lightbulb aria-hidden="true" className="size-4 text-primary" />
        <span className="mr-auto">
          {t(platform === "ios" ? "upload.guide.iosTitle" : "upload.guide.androidTitle")}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <ol className="grid list-decimal gap-2 px-4 pb-4 pl-9 text-pretty text-muted-foreground marker:text-primary">
        {STEPS[platform].map((key) => (
          <li key={key}>{t(key)}</li>
        ))}
      </ol>
    </details>
  );
}
