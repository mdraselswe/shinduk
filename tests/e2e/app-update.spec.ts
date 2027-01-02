import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** An installed app that is older than the newest release says so, and leads to the file for its device. */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");
const home = `${localePath(locale, "/app").replace(/\/$/, "")}/`;

async function asAndroid(page: Page, version: number) {
  await page.addInitScript((version) => {
    const port = {
      onmessage: null as ((event: { data: string }) => void) | null,
      postMessage(message: string) {
        const { id, call } = JSON.parse(message) as { id: number; call: string };
        const result = call === "hello" ? { version, unrestricted: true } : call === "inbox" ? [] : null;
        setTimeout(() => port.onmessage?.({ data: JSON.stringify({ id, result }) }));
      },
    };
    Object.assign(window, { shindukAndroid: port });
  }, version);
}

/** What the browser outside would open. An empty answer leaves the page where it is, as the apps do. */
async function opened(page: Page): Promise<string[]> {
  const urls: string[] = [];
  await page.route("https://github.com/**", (route) => {
    urls.push(route.request().url());
    return route.fulfill({ status: 204 });
  });
  return urls;
}

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test("an older Android app leads to the new one, and Later keeps it quiet", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await asAndroid(page, site.apps.androidVersion - 1);
  const urls = await opened(page);
  await openDemoLibrary(page, { empty: true });
  await page.goto(home);

  const notice = page.getByRole("dialog", { name: m["deviceApp.update"] });
  await expect(notice.getByText(m["update.newsScan"])).toBeVisible();
  await accessible(page);
  await notice.getByRole("button", { name: m["update.get"] }).click();
  await expect.poll(() => urls).toEqual([`${site.apps.downloads}/${site.apps.android}`]);
  const steps = page.getByRole("dialog", { name: m["update.nextTitle"] });
  await expect(steps.getByText(m["update.androidInstall"])).toBeVisible();
  await accessible(page);
  await steps.getByRole("button", { name: m["common.close"] }).click();
  await expect(steps).toBeHidden();

  await page.reload();
  await page.waitForTimeout(3000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the newest Android app says nothing", async ({ page }) => {
  await asAndroid(page, site.apps.androidVersion);
  await openDemoLibrary(page, { empty: true });
  await page.goto(home);
  await page.waitForTimeout(3000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

const DESKTOPS = [
  { os: "windows", system: "Windows NT 10.0; Win64; x64", step: "update.windowsOpen" },
  { os: "mac", system: "Macintosh; Intel Mac OS X 10_15_7", step: "update.macReplace" },
] as const;
for (const { os, system, step } of DESKTOPS)
  test.describe(os, () => {
    test.use({
      userAgent: `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Shinduk/0.1.0 Chrome/150.0.0.0 Electron/42.0.0 Safari/537.36`,
    });
    test(`an older app on ${os} leads to its own file`, async ({ page, isMobile }) => {
      test.skip(isMobile, "a computer");
      await page.addInitScript((platform) => {
        Object.assign(window, {
          shindukDesktop: {
            platform,
            getAutostart: () => Promise.resolve(true),
            setAutostart: () => Promise.resolve(true),
            setStatus: () => undefined,
            allowDeleting: () => Promise.resolve(false),
          },
        });
      }, os);
      const urls = await opened(page);
      await openDemoLibrary(page, { empty: true });
      await page.goto(home);
      await page.getByRole("dialog").getByRole("button", { name: m["update.get"] }).click();
      await expect.poll(() => urls).toEqual([`${site.apps.downloads}/${site.apps[os]}`]);
      await expect(page.getByText(m[step])).toBeVisible();
    });
  });
