"use client";

import { site } from "@/config";

const SCREENS = { phone: "(max-width: 639.98px)", desktop: "(min-width: 640px)" } as const;

/**
 * Asks for AppPreview's big picture as soon as the page starts to load: the one
 * that fits the screen and the device's theme. React moves the links to <head>.
 *
 * Only in the page's HTML. From a Server Component the links would also be in
 * the data of the page in the other language, which is fetched ahead, and its
 * picture would be downloaded for nothing.
 */
export function EarlyShots({ locale }: { locale: string }) {
  if (typeof window !== "undefined") return null;
  const { defaultMode } = site.theme;
  return (["phone", "desktop"] as const).flatMap((screen) =>
    (["light", "dark"] as const)
      .filter((theme) => defaultMode === "system" || defaultMode === theme)
      .map((theme) => (
        <link
          key={`${screen}-${theme}`}
          rel="preload"
          as="image"
          href={`/shots/${screen}-${locale}-${theme}.webp`}
          media={
            defaultMode === "system"
              ? `${SCREENS[screen]} and (prefers-color-scheme: ${theme})`
              : SCREENS[screen]
          }
          fetchPriority="high"
        />
      )),
  );
}
