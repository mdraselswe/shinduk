import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/** Moving files to another folder: only the index changes, and Undo puts them back. */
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

/** A file of the demo library, read back from IndexedDB. */
const pathOf = (page: Page, id: string) =>
  page.evaluate(
    async ({ name, id }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(new Error("open failed"));
      });
      const row = await new Promise<{ path: string } | undefined>((resolve) => {
        const req = db.transaction("files").objectStore("files").get(id);
        req.onsuccess = () => resolve(req.result as { path: string } | undefined);
      });
      db.close();
      return row?.path ?? "";
    },
    { name: DB_NAME, id },
  );

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
  await openDemoLibrary(page, { media: 30 });
});

// f1 is a phone pick; f0 is in the PC's Pictures folder (it stays put on the PC: originPath).
for (const [source, id] of [
  ["phone", "f1"],
  ["pictures", "f0"],
] as const)
  test(`a ${source} photo moves to a new folder, and back with Undo`, async ({ page, isMobile }) => {
    const from = await pathOf(page, id);
    const dir = from.split("/").slice(0, -1).join("/");
    const name = from.split("/").at(-1) ?? "";
    await page.goto(`${url("/app/files")}?source=${source}&path=${encodeURIComponent(dir)}`);
    const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name }) });
    if (isMobile) {
      await row.getByRole("button", { name: new RegExp(`^${m["common.more"]}`) }).click();
      await page.getByRole("dialog").getByRole("button", { name: m["files.selectOne"] }).click();
    } else {
      await row.hover();
      await row.getByRole("checkbox").click();
    }
    const bar = page.getByRole("toolbar", { name: m["files.selected"].replace("{count}", "1") });
    await bar
      .getByRole("button", { name: m["files.moveShort"], exact: true })
      .filter({ visible: true })
      .click();

    const dialog = page.getByRole("dialog", {
      name: m["files.moveTitle"].replace("{count} {count|item|items}", "1 item"),
    });
    await dialog.getByRole("button", { name: m["files.newFolder"] }).click();
    await dialog.getByRole("textbox").fill("Trip");
    await dialog.getByRole("button", { name: m["files.newFolderAdd"], exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Trip", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole("button", { name: m["files.moveHere"] }).click();

    await expect(row).toHaveCount(0);
    await expect.poll(() => pathOf(page, id)).toBe(`Trip/${name}`);
    await page.getByRole("button", { name: m["files.undo"], exact: true }).click();
    await expect.poll(() => pathOf(page, id)).toBe(from);
    await expect(row).toHaveCount(1);
  });
