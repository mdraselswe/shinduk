/**
 * Internal pages, without the locale prefix and without a trailing slash
 * (the build adds it: `trailingSlash: true`). Add a page here when you create
 * one under src/app/[locale]/. Link to them with `localeHref(locale, ROUTES.x)`
 * (src/lib/locale-href.ts), which adds the prefix for non-default languages.
 * Plain data (no Next imports) so scripts can read it too.
 */
export const ROUTES = {
  home: "/",
  privacy: "/privacy",
  /** Public download page for share links (the key is in the #fragment). */
  share: "/s",
  /** Public upload page for a guest's link to a guest folder (the key is in the #fragment). */
  guest: "/g",
  app: "/app",
  files: "/app/files",
  photos: "/app/photos",
  /** People found in photos; `?id=` shows one person. */
  people: "/app/people",
  /** Custom albums; `?id=` shows one album. */
  albums: "/app/albums",
  upload: "/app/upload",
  /** Files in the person's other Telegram chats, to copy into the library. */
  chats: "/app/chats",
  vault: "/app/vault",
  shares: "/app/shares",
  /** Guest upload folders. */
  drops: "/app/drops",
  trash: "/app/trash",
  settings: "/app/settings",
  /** Design-system preview, development only (not in the sitemap; robots.txt disallows it). */
  dev: "/dev",
} as const;

export type AppRoute = (typeof ROUTES)[keyof typeof ROUTES];

/** Pages listed in the sitemap (each in every language). */
export const SITEMAP_ROUTES: readonly string[] = [ROUTES.home, ROUTES.privacy];

/** The served URL of a route (`/about` → `/about/`). */
export const pageUrl = (route: string) => (route.endsWith("/") ? route : `${route}/`);
