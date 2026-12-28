import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/** Earlier versions of a file, the Google Photos import and the Telegram chats screen (ADR 0013). */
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
  await openDemoLibrary(page);
});

test("a changed file lists its earlier version and puts it back as a copy", async ({ page }) => {
  // The demo's first document gets an earlier version, as the upload engine leaves one.
  const name = await page.evaluate(async (dbName) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(dbName);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error("no db"));
    });
    const files = db.transaction("files", "readwrite").objectStore("files");
    const all = await new Promise<Record<string, unknown>[]>((resolve) => {
      const req = files.getAll();
      req.onsuccess = () => resolve(req.result as Record<string, unknown>[]);
    });
    const current = all.find(
      // One at the top of the folders, so the Files screen shows it at once.
      (f) => f.kind === "document" && !f.trashedAt && !f.vault && !String(f.path).includes("/"),
    );
    if (!current) throw new Error("no document");
    const at = Date.now() - 86_400_000;
    files.put({
      ...current,
      id: "older-1",
      replacedBy: current.id,
      trashedAt: at,
      changedAt: at,
      modifiedAt: at - 1000,
    });
    return current.name as string;
  }, DB_NAME);

  await page.goto(url("/app/files"));
  // The Files screen opens on its folders and what was added lately: find it by name.
  await page.getByRole("textbox", { name: m["files.searchPlaceholder"] }).fill(name);
  const row = page.getByRole("listitem").filter({ hasText: name }).first();
  await row.getByRole("button", { name: new RegExp(`^${m["common.more"]}`) }).click();
  await page
    .getByRole("menuitem", { name: m["files.info"] })
    .or(page.getByRole("button", { name: m["files.info"] }))
    .first()
    .click();
  const details = page.getByRole("dialog");
  await expect(
    details.getByRole("heading", {
      name: m["versions.title"].replace("{count|version|versions}", "version").replace("{count}", "1"),
    }),
  ).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await details
    .getByRole("button", { name: new RegExp(`^${m["versions.restore"].split("{")[0] ?? ""}`) })
    .click();
  await expect(page.getByText(m["versions.restored"].split("{")[0] ?? "")).toBeVisible();

  // Not in the trash: it belongs to its file.
  await page.goto(url("/app/trash"));
  await expect(page.getByRole("heading", { name: m["trash.title"] }).first()).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
});

test("Google Photos and Telegram chats are offered on the upload screen", async ({ page }) => {
  await page.goto(url("/app/upload"));
  await page.getByRole("button", { name: new RegExp(m["takeout.row"]) }).click();
  const dialog = page.getByRole("dialog", { name: m["takeout.title"] });
  await expect(dialog.getByRole("button", { name: m["takeout.choose"] })).toBeVisible();
  await expect(dialog.getByRole("button", { name: m["takeout.chooseZips"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  // The .zip parts go straight in; the next step asks where to unpack them.
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: "takeout-001.zip", mimeType: "application/zip", buffer: Buffer.from("PK") },
    { name: "takeout-002.zip", mimeType: "application/zip", buffer: Buffer.from("PK") },
  ]);
  await expect(dialog.getByText(/^2\D/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: m["takeout.unpackHere"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: new RegExp(m["chats.row"]) }).click();
  await expect(page).toHaveURL(/\/app\/chats\/?$/);
  // Telegram never answers here: the list waits, shaped like itself.
  await expect(page.getByRole("status", { name: m["app.loading"] })).toBeVisible();
  await expect(page.getByRole("heading", { name: m["chats.title"] }).first()).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

test("an iPhone that drops a whole pick says so, and one closed at once does not", async ({ browser }) => {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await openDemoLibrary(page);
  await page.goto(url("/app/upload"));
  const pickAndCancel = async (after: number) => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: new RegExp(m["upload.pickPhotos"]) }).click();
    await chooser;
    await page.evaluate((ms) => {
      const real = Date.now;
      Date.now = () => real() + ms;
      document
        .querySelector('input[type="file"][accept="image/*,video/*"]')
        ?.dispatchEvent(new Event("cancel", { bubbles: true }));
      Date.now = real;
    }, after);
  };
  const message = page.getByText(m["upload.pickEmpty"]);
  await pickAndCancel(0);
  await expect(message).toHaveCount(0);
  await pickAndCancel(60_000);
  await expect(message).toBeVisible();
  await expect(page.getByRole("button", { name: m["upload.pickAgain"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await context.close();
});
