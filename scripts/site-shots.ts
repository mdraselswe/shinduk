/**
 * Makes the app pictures on the landing page (public/shots) from the demo
 * library. Run it again after a visible change to the app:
 *   pnpm build && pnpm start   (in another terminal)
 *   node scripts/site-shots.ts [--base http://localhost:3000]
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { site } from "../src/config/index.ts";
import { openDemoLibrary } from "../tests/e2e/support/demo-library.ts";

const at = process.argv.indexOf("--base");
const baseURL = at === -1 ? "http://localhost:3000" : process.argv[at + 1];
const out = path.resolve("public/shots");
mkdirSync(out, { recursive: true });

const SHOTS = {
  desktop: { viewport: { width: 1440, height: 900 }, scale: 1, page: "/app/photos/", touch: false },
  phone: { viewport: { width: 390, height: 800 }, scale: 2, page: "/app/", touch: true },
};

const browser = await chromium.launch();
for (const [name, shot] of Object.entries(SHOTS)) {
  for (const theme of ["light", "dark"] as const) {
    for (const locale of site.i18n.locales) {
      const context = await browser.newContext({
        baseURL,
        viewport: shot.viewport,
        deviceScaleFactor: shot.scale,
        isMobile: shot.touch,
        hasTouch: shot.touch,
        colorScheme: theme,
        serviceWorkers: "block",
        timezoneId: site.i18n.timeZone,
      });
      const page = await context.newPage();
      await openDemoLibrary(page, {});
      const prefix = locale === site.i18n.defaultLocale ? "" : `/${locale}`;
      await page.goto(prefix + shot.page);
      await page.waitForTimeout(1500);
      if (name === "desktop") {
        // Past "On this day", so the pictures fill the page; then the scroll handle goes away.
        await page.mouse.move(800, 500);
        await page.mouse.wheel(0, 300);
        await page.waitForTimeout(3000);
      }
      const png = await page.screenshot();
      await sharp(png)
        .webp({ quality: 78 })
        .toFile(path.join(out, `${name}-${locale}-${theme}.webp`));
      await context.close();
    }
  }
}
await browser.close();
