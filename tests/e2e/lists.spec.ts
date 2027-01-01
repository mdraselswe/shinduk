import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** Finding, sorting and handling files and folders, and the way out of the app. */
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
const starts = (label: string) => new RegExp(`^${label}`);
/** Opens a file's menu. It is a sheet with buttons on a phone, a menu on a desktop. */
const choose = async (page: Page, isMobile: boolean, item: string) => {
  const menu = isMobile ? page.getByRole("dialog") : page.getByRole("menu");
  const role = isMobile ? "button" : "menuitem";
  await menu.getByRole(role, { name: item, exact: true }).click();
};
/** The names of the files on screen, in order, by their "More" buttons. */
const names = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("button", { name: starts(`${m["common.more"]}: `) })
    .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")?.split(": ")[1] ?? ""));

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
  await openDemoLibrary(page, { media: 30 });
});

test("files are sorted both ways, and the choice is remembered", async ({ page }) => {
  const folder = `${url("/app/files")}?source=docs&path=${encodeURIComponent("Work/Clients")}`;
  await page.goto(folder);
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
  // The heading comes before the list does.
  await expect.poll(async () => (await names(page)).length).toBeGreaterThan(5);
  const before = await names(page);
  await page.getByRole("button", { name: m["files.sortAndFilter"] }).click();
  const panel = page.getByRole("dialog", { name: m["files.sortAndFilter"] });
  await panel.getByRole("button", { name: m["files.sort.reverse"] }).click();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect.poll(() => names(page)).toEqual([...before].reverse());
  await page.reload();
  await expect.poll(() => names(page)).toEqual([...before].reverse());
});

test("a filter narrows the list, and the words may be in any order", async ({ page }) => {
  await page.goto(url("/app/files"));
  await page.getByRole("button", { name: m["files.kind.audio"], exact: true }).click();
  await expect.poll(async () => (await names(page)).every((n) => /\.(m4a|mp3)$/.test(n))).toBe(true);
  await page.getByRole("button", { name: m["files.kind.audio"], exact: true }).click();
  await page.getByRole("button", { name: m["files.kind.document"], exact: true }).click();
  await page
    .getByRole("textbox", { name: m["files.searchPlaceholder"] })
    .filter({ visible: true })
    .fill("scan clients");
  await expect.poll(() => names(page)).toEqual(["Passport scan.pdf"]);
});

test("the viewer goes to the next file and back", async ({ page }) => {
  await page.goto(url("/app/photos"));
  await page
    .getByRole("button", { name: starts(m["files.open"]) })
    .first()
    .click();
  const heading = page.getByRole("dialog").getByRole("heading");
  await expect(heading).toBeVisible();
  const first = (await heading.textContent()) ?? "";
  await page.keyboard.press("ArrowRight");
  await expect(heading).not.toHaveText(first);
  await page.keyboard.press("ArrowLeft");
  await expect(heading).toHaveText(first);
});

test("a file gets a new name and keeps its ending", async ({ page, isMobile }) => {
  await page.goto(`${url("/app/files")}?source=docs&path=Home`);
  await page.getByRole("button", { name: `${m["common.more"]}: Passport scan.pdf` }).click({ force: true });
  await choose(page, isMobile, m["files.renameFile"]);
  const dialog = page.getByRole("dialog", { name: m["files.renameFile"], exact: true });
  await dialog.getByRole("textbox").fill("Passport 2030");
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole("button", { name: m["common.save"] }).click();
  await expect.poll(() => names(page)).toContain("Passport 2030.pdf");
});

test("a whole folder goes to the trash, comes back, and one file stays there", async ({ page, isMobile }) => {
  await page.goto(`${url("/app/files")}?source=docs`);
  const folder = page.getByRole("button", { name: `${m["common.more"]}: Home` });
  await folder.click();
  await choose(page, isMobile, m["files.trash"]);
  await expect(folder).toHaveCount(0);
  await page.getByRole("button", { name: m["files.undo"], exact: true }).click();
  await expect(folder).toBeVisible();

  await page.goto(`${url("/app/files")}?source=docs&path=Home`);
  await page.getByRole("button", { name: `${m["common.more"]}: notes.txt` }).click({ force: true });
  await choose(page, isMobile, m["files.trash"]);
  await expect.poll(() => names(page)).not.toContain("notes.txt");
  await page.goto(url("/app/trash"));
  await expect.poll(() => names(page)).toContain("notes.txt");
  await page.getByRole("button", { name: `${m["common.more"]}: notes.txt` }).click({ force: true });
  await choose(page, isMobile, m["trash.restore"]);
  await expect.poll(() => names(page)).not.toContain("notes.txt");
});

test("signing out says what stays on this device first", async ({ page }) => {
  await page.goto(url("/app/settings"));
  await page
    .getByRole("button", { name: m["app.signOut"], exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(dialog.getByText(m["settings.signOutKeeps"])).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole("checkbox").click();
  await expect(dialog.getByText(m["settings.signOutKeeps"])).toHaveCount(0);
  await dialog.getByRole("button", { name: m["common.cancel"] }).click();
  await expect(dialog).toHaveCount(0);
});
