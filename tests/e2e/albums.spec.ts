import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** Albums: made from a selection, opened, emptied with undo, and deleted (the files stay). */
const locale = site.i18n.defaultLocale;
const url = (route: string) => {
  const p = localePath(locale, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(" ") ?? ""})`);
};

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
  await openDemoLibrary(page, { media: 30 });
});

test("an album is made from selected files, emptied with undo and deleted", async ({ page, isMobile }) => {
  // A phone's menus are sheets of buttons; a desktop's are menus.
  const item = isMobile ? "button" : "menuitem";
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
  await bar
    .getByRole("button", { name: m["albums.addShort"], exact: true })
    .filter({ visible: true })
    .click();

  const picker = page.getByRole("dialog", { name: m["albums.add"] });
  await expect(picker.getByText(m["albums.none"])).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await picker.getByRole("button", { name: m["albums.new"] }).click();
  const naming = page.getByRole("dialog", { name: m["albums.new"] });
  await naming.getByRole("textbox", { name: m["albums.nameLabel"] }).fill("Cox's Bazar");
  await naming.getByRole("button", { name: m["albums.create"] }).click();
  await page.getByRole("button", { name: m["albums.open"], exact: true }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Cox's Bazar" })).toBeVisible();
  const photo = page.getByRole("button", { name: new RegExp(`^${m["files.open"]}: IMG_`) });
  await expect(photo).toHaveCount(1);
  expect(await axe(page)).toEqual([]);

  // The whole album can be shared as a link, named after it.
  await page.getByRole("button", { name: m["albums.share"] }).click();
  const sharing = page.getByRole("dialog", { name: m["share.title"].replace("{name}", "Cox's Bazar") });
  await expect(sharing.getByRole("heading", { name: m["share.linkTitle"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sharing).toBeHidden();

  // Take it out, then put it back from the toast.
  if (isMobile) {
    // A phone selects with a hold, then removes from the selection bar.
    await photo.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, bubbles: true });
    await page.waitForTimeout(800);
    await photo.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true, bubbles: true });
    await page
      .getByRole("toolbar")
      .getByRole("button", { name: m["albums.removeShort"], exact: true })
      .filter({ visible: true })
      .click();
  } else {
    await photo.click({ button: "right" });
    await page.getByRole(item, { name: m["albums.remove"] }).click();
  }
  await expect(page.getByText(m["albums.emptyAlbum"])).toBeVisible();
  await page.getByRole("button", { name: m["albums.undo"], exact: true }).click();
  await expect(photo).toHaveCount(1);

  // The list shows it with its count.
  await page.goto(url("/app/albums"));
  const card = page.getByRole("link", { name: /Cox's Bazar/ });
  await expect(card).toContainText(
    m["albums.count"].replace("{count}", "1").replace(/\{count\|(\w+)\|\w+\}/, "$1"),
  );
  expect(await axe(page)).toEqual([]);

  // Deleting the album keeps the file.
  await card.click();
  await page.getByRole("button", { name: m["common.more"], exact: true }).click();
  await page.getByRole(item, { name: m["albums.delete"] }).click();
  await page
    .getByRole("dialog", { name: m["albums.deleteTitle"].replace("{name}", "Cox's Bazar") })
    .getByRole("button", { name: m["albums.delete"] })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: m["albums.title"] })).toBeVisible();
  await expect(page.getByText(m["albums.empty"])).toBeVisible();
  await page.goto(url("/app/files"));
  await expect(row).toBeVisible();
});
