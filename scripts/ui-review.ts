/**
 * Takes a screenshot of every screen with a demo library (no Telegram needed), to
 * review a design change by eye:
 *   pnpm build && pnpm start   (in another terminal)
 *   node scripts/ui-review.ts <folder> [--base http://localhost:3000] [--prefix /bn] [--only photos,files]
 *                             [--view mobile|desktop|tablet|small] [--theme light|dark]
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { openDemoLibrary } from "../tests/e2e/support/demo-library.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const out = path.resolve(args[0] ?? "test-results/ui-review");
const baseURL = flag("base") ?? "http://localhost:3000";
const prefix = flag("prefix") ?? "";
const only = flag("only")?.split(",");

const VIEWS = {
  mobile: { width: 390, height: 844, mobile: true },
  small: { width: 360, height: 640, mobile: true },
  tablet: { width: 820, height: 1100, mobile: true },
  desktop: { width: 1440, height: 900, mobile: false },
};
const SCREENS: Record<string, string> = {
  home: "/app/",
  photos: "/app/photos/",
  files: "/app/files/",
  folder: "/app/files/?source=docs",
  upload: "/app/upload/",
  vault: "/app/vault/",
  shares: "/app/shares/",
  trash: "/app/trash/",
  settings: "/app/settings/",
};

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const [view, size] of Object.entries(VIEWS)) {
  if (flag("view") ? flag("view") !== view : view === "small" || view === "tablet") continue;
  for (const theme of ["light", "dark"] as const) {
    if (flag("theme") && flag("theme") !== theme) continue;
    const context = await browser.newContext({
      baseURL,
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.mobile ? 2 : 1,
      isMobile: size.mobile,
      hasTouch: size.mobile,
      colorScheme: theme,
      serviceWorkers: "block",
      timezoneId: "Asia/Dhaka",
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => console.log(`[${view}/${theme}] page error: ${e.message}`));
    await openDemoLibrary(page, { uploading: true });
    for (const [name, url] of Object.entries(SCREENS)) {
      if (only && !only.includes(name)) continue;
      await page.goto(prefix + url);
      await page.waitForTimeout(900);
      await page.screenshot({ path: path.join(out, `${name}-${view}-${theme}.png`) });
    }
    await context.close();
  }
}
await browser.close();
