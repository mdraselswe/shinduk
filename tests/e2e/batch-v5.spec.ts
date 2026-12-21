import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** Moving files into the vault, and the other additions of December 2026. */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");
const url = (route: string) => {
  const p = localePath(locale, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(" ") ?? ""})`);
};

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
  await openDemoLibrary(page, { media: 30 });
});

test("selected files offer the vault, which asks to be set up first", async ({ page, isMobile }) => {
  await page.goto(url("/app/files"));
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: /IMG_/ }) })
    .first();
  if (isMobile) {
    await row.getByRole("button", { name: new RegExp(`^${m["common.more"]}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: m["files.selectOne"] }).click();
  } else {
    await row.hover();
    await row.getByRole("checkbox").click();
  }
  const bar = page.getByRole("toolbar", { name: m["files.selected"].replace("{count}", "1") });
  // Albums keep their place next to it.
  await expect(
    bar.getByRole("button", { name: m["albums.addShort"], exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await bar
    .getByRole("button", { name: m["vaultMove.short"], exact: true })
    .filter({ visible: true })
    .click();

  const dialog = page.getByRole("dialog", { name: m["vaultMove.title"] });
  await expect(dialog.getByText(m["vaultMove.noVault"])).toBeVisible();
  await expect(dialog.getByText(m["vaultMove.device"])).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole("button", { name: m["vaultMove.setUp"] }).click();
  await expect(page).toHaveURL(/\/app\/vault\/?$/);
});

test("guest folders explain themselves and ask for a name", async ({ page }) => {
  await page.goto(url("/app/drops"));
  await expect(page.getByRole("heading", { name: m["drops.title"], level: 1 })).toBeVisible();
  await expect(page.getByText(m["drops.none"])).toBeVisible();
  await page.getByRole("button", { name: m["drops.new"] }).first().click();
  const dialog = page.getByRole("dialog", { name: m["drops.new"] });
  await expect(dialog.getByRole("button", { name: m["drops.create"] })).toBeDisabled();
  await dialog.getByLabel(m["drops.name"]).fill("Wedding photos");
  await expect(dialog.getByRole("button", { name: m["drops.create"] })).toBeEnabled();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a guest link that is cut short says so", async ({ page }) => {
  await page.goto(`${url("/g")}#not-a-link`);
  await expect(page.getByRole("heading", { name: m["guest.problem.invalid"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test("Photos offers look-alikes, compared on the device", async ({ page }) => {
  await page.goto(url("/app/photos"));
  await page
    .getByRole("button", { name: m["photos.show.similar"], exact: true })
    .filter({ visible: true })
    .first()
    .click();
  // Compared on the device, then either groups or "none"; never a failure.
  await expect(page.getByText(m["lookAlike.scanning"])).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText(m["lookAlike.failed"])).toBeHidden();
  await expect(
    page
      .getByText(m["lookAlike.none"])
      .or(
        page.getByRole("button", {
          name: new RegExp(`^${m["lookAlike.trash"].replace("{count}", "[\\d০-৯]+")}$`),
        }),
      ),
  ).toBeVisible();
  expect(await axe(page)).toEqual([]);
});
