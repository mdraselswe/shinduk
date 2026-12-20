import type { ComponentProps } from "react";
import { site } from "@/config";
import { getLocale } from "@/i18n/server";
import { cn } from "@/lib/utils";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 780, height: 1600 };

/**
 * The real app on a desktop and a phone, in the visitor's language and theme.
 * The pictures are made from the demo library by `node scripts/site-shots.ts`.
 * Only the picture for the current theme is fetched: a lazy image that is not
 * displayed never loads. The big one is the first thing people see, so it is
 * asked for early (EarlyShot); otherwise it would wait behind all the scripts.
 */
export async function AppPreview({ alt, className }: { alt: string; className?: string }) {
  const locale = await getLocale();
  return (
    <div role="img" aria-label={alt} className={cn("relative pb-8 md:pb-14", className)}>
      <EarlyShot name={`phone-${locale}`} media="(max-width: 639.98px)" />
      <EarlyShot name={`desktop-${locale}`} media="(min-width: 640px)" />
      <Shot
        name={`desktop-${locale}`}
        {...DESKTOP}
        className="rounded-2xl border-4 border-card shadow-(--shadow-overlay) max-sm:hidden md:rounded-3xl md:border-8"
      />
      <Shot
        name={`phone-${locale}`}
        {...PHONE}
        className="rounded-[2rem] border-[6px] border-foreground/90 bg-foreground/90 shadow-(--shadow-overlay) max-sm:mx-auto max-sm:w-64 sm:absolute sm:right-4 sm:bottom-0 sm:w-[21%] sm:rounded-[1.25rem] sm:border-4 md:right-10 lg:rounded-[2rem] lg:border-[6px] dark:border-border dark:bg-border"
      />
    </div>
  );
}

const THEMES = ["light", "dark"] as const;

/** React moves these into <head>. The browser fetches the one that fits the screen and the device's theme. */
function EarlyShot({ name, media }: { name: string; media: string }) {
  const { defaultMode } = site.theme;
  return THEMES.filter((theme) => defaultMode === "system" || defaultMode === theme).map((theme) => (
    <link
      key={theme}
      rel="preload"
      as="image"
      href={`/shots/${name}-${theme}.webp`}
      media={defaultMode === "system" ? `${media} and (prefers-color-scheme: ${theme})` : media}
      fetchPriority="high"
    />
  ));
}

function Shot({ name, className, ...props }: { name: string } & Omit<ComponentProps<"img">, "src" | "alt">) {
  return THEMES.map((theme) => (
    // The export has no image server; these are already small WebP files.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={theme}
      src={`/shots/${name}-${theme}.webp`}
      alt=""
      loading="lazy"
      decoding="async"
      className={cn("h-auto w-full", className, theme === "light" ? "dark:hidden" : "not-dark:hidden")}
      {...props}
    />
  ));
}
