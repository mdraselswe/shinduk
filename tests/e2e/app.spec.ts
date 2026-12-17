import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";

const url = (locale: string, route: string) => {
  const p = localePath(locale, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const text = (locale: string) => {
  const messages = CATALOGUE[locale];
  if (!messages) throw new Error(`No messages for ${locale}`);
  return messages;
};

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help}`);
};

test.describe("app", () => {
  for (const locale of site.i18n.locales) {
    test(`the app gate renders in ${locale} without accessibility violations`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(url(locale, "/app"));
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      // Signed out: the sign-in screen (or the "not configured" notice in a build without API keys).
      const m = text(locale);
      await expect(
        page.getByRole("heading", { name: m["signin.title"] }).or(page.getByText(m["app.notConfigured"])),
      ).toBeVisible({
        timeout: 20_000,
      });
      expect(await axe(page)).toEqual([]);
    });
  }

  test("the share page explains a broken link", async ({ page }) => {
    const m = text(site.i18n.defaultLocale);
    await page.goto(`${url(site.i18n.defaultLocale, "/s")}#not-a-real-link`);
    await expect(page.getByRole("alert").filter({ hasText: m["dl.invalid"] })).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("app pages are private: noindex and disallowed in robots", async ({ page, request }) => {
    await page.goto(url(site.i18n.defaultLocale, "/app"));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toMatch(/Disallow: \/app/);
  });
});
