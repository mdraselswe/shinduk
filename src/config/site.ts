import { siteSchema, type SiteConfig } from "./schema.ts";

/**
 * ✏️ The main file to edit for a new project: brand, colours, languages,
 * contact, SEO and render mode. Everything here is validated by `siteSchema`.
 * Fonts: src/config/fonts.ts · UI text: src/i18n/messages · page content: src/content.
 */
const site: SiteConfig = {
  name: "Shinduk",
  shortName: "Shinduk",
  /** Web app manifest and package description. Page meta text is `meta.description` in each language file. */
  description:
    "Organised, private backup of your PC and phone files in your own Telegram cloud: folders, a photo timeline, original quality, sharing and a locked vault.",
  url: "https://shinduk.shojashapta.com",
  i18n: {
    defaultLocale: "en",
    locales: ["en", "bn"],
    timeZone: "Asia/Dhaka",
    currency: "BDT",
    numbering: { bn: "beng" },
  },
  render: "static",
  renderLocked: true,
  host: "other",
  privatePaths: ["/app"],
  theme: {
    defaultMode: "system",
    primary: { light: "oklch(0.51 0.095 192)", dark: "oklch(0.78 0.11 186)" },
    primaryForeground: { light: "oklch(0.99 0.004 200)", dark: "oklch(0.19 0.03 200)" },
    background: { light: "#f0f3f7", dark: "#0b0f15" },
    highlight: { light: "oklch(0.7 0.12 75)", dark: "oklch(0.8 0.11 80)" },
  },
  contact: {
    email: "mdraselswe@gmail.com",
  },
  apps: {
    downloads: "https://github.com/mdraselswe/shinduk/releases/latest/download",
    windows: "Shinduk-Setup.exe",
    mac: "Shinduk.dmg",
    linux: "Shinduk.AppImage",
    android: "Shinduk.apk",
    androidVersion: 1,
  },
  socials: [{ kind: "github", url: "https://github.com/mdraselswe/shinduk" }],
  seo: {
    title: "Shinduk — your files, safe in your own Telegram cloud",
    keywords: ["telegram backup", "telegram cloud storage", "photo backup", "file backup", "শিন্দুক", "ব্যাকআপ"],
  },
};

export const siteConfig = siteSchema.parse(site);
