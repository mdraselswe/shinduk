import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { createVaultKeys } from "../../src/features/vault/vault-keys.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/**
 * The signed-in app with a demo library (no Telegram): every screen opens on a
 * phone and a desktop, and the things people do most work.
 */
const locale = site.i18n.defaultLocale;
const url = (route: string, l = locale) => {
  const p = localePath(l, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const text = (l = locale) => {
  const messages = CATALOGUE[l];
  if (!messages) throw new Error(`No messages for ${l}`);
  return messages;
};
const m = text();

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(" ") ?? ""})`);
};

const SCREENS = [
  ["/app", m["app.home"], "app.home"],
  ["/app/photos", m["photos.title"], "app.photos"],
  ["/app/albums", m["albums.title"], "app.albums"],
  ["/app/people", m["people.title"], "app.people"],
  ["/app/files", m["files.title"], "app.files"],
  ["/app/upload", m["upload.title"], "app.upload"],
  ["/app/vault", m["vault.title"], "app.vault"],
  ["/app/shares", m["shares.title"], "app.shares"],
  ["/app/trash", m["trash.title"], "app.trash"],
  ["/app/settings", m["settings.title"], "app.settings"],
] as const;

test.describe("library", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDemoLibrary(page, { media: 60 });
  });

  for (const [route, title, name] of SCREENS) {
    test(`${route} opens with no accessibility violations`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(url(route));
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page).toHaveTitle(`${m[name]} · ${site.name}`);
      await page.waitForTimeout(600);
      expect(await axe(page)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test("the app reads in the other language too", async ({ page }) => {
    const other = site.i18n.locales.find((l) => l !== locale);
    test.skip(!other, "one language");
    await page.goto(url("/app", other));
    await expect(page.locator("html")).toHaveAttribute("lang", other ?? "");
    await expect(page.getByRole("heading", { level: 1, name: text(other)["app.home"] })).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("moves between screens: tabs on a phone, the sidebar on a desktop", async ({ page, isMobile }) => {
    await page.goto(url("/app"));
    const nav = page.getByRole("navigation", { name: m[isMobile ? "nav.mobile" : "app.nav"] });
    await nav.getByRole("link", { name: m["app.photos"] }).click();
    await expect(page.getByRole("heading", { level: 1, name: m["photos.title"] })).toBeVisible();
    if (isMobile) {
      // What doesn't fit in the tabs is in the More sheet.
      await nav.getByRole("button", { name: m["app.more"] }).click();
      await page.getByRole("dialog").getByRole("link", { name: m["app.settings"] }).click();
    } else {
      await nav.getByRole("link", { name: m["app.trash"] }).click();
      await expect(page.getByRole("heading", { level: 1, name: m["trash.title"] })).toBeVisible();
      await page.goto(url("/app/settings"));
    }
    await expect(page.getByRole("heading", { level: 1, name: m["settings.title"] })).toBeVisible();
  });

  test("a photo opens in the viewer and closes again", async ({ page }) => {
    await page.goto(url("/app/photos"));
    await page
      .getByRole("button", { name: new RegExp(`^${m["files.open"]}`) })
      .first()
      .click();
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
  });

  test("files can be selected and the selection cleared", async ({ page, isMobile }) => {
    await page.goto(url("/app/files"));
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: /IMG_/ }) })
      .first();
    if (isMobile) {
      // A phone selects from the file's menu (or a long press).
      await row.getByRole("button", { name: new RegExp(`^${m["common.more"]}`) }).click();
      await page.getByRole("dialog").getByRole("button", { name: m["files.selectOne"] }).click();
    } else {
      await row.hover();
      await row.getByRole("checkbox").click();
    }
    const bar = page.getByRole("toolbar", { name: m["files.selected"].replace("{count}", "1") });
    // The bar itself has no size: its parts are pinned to the edges of the screen.
    const clear = bar.getByRole("button", { name: m["files.clearSelection"] }).filter({ visible: true });
    await expect(clear).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await clear.click();
    await expect(bar).toHaveCount(0);
  });

  test("search finds a file from anywhere", async ({ page, isMobile }) => {
    await page.goto(url("/app"));
    await expect(page.getByRole("heading", { level: 1, name: m["app.home"] })).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: m["palette.open"] }).click();
    else await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", { name: m["palette.placeholder"] });
    await box.fill("Passport");
    await expect(page.getByRole("option", { name: /Passport scan\.pdf/ }).first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("no vault is made while nobody can say whether there is one already", async ({ page, context }) => {
    await page.goto(url("/app/vault"));
    await page.getByLabel(m["vault.password"], { exact: true }).fill("correct horse 12");
    await page.getByLabel(m["vault.passwordAgain"]).fill("correct horse 12");
    await context.setOffline(true);
    await page.getByRole("button", { name: m["vault.create"] }).click();
    await expect(page.getByText(m["vault.checkFailed"])).toBeVisible();
    await expect(page.getByText(m["vault.savedConfirm"])).toBeHidden();
  });

  test("the vault is opened with its password, locked and opened again", async ({ page }) => {
    // Headless browsers have no GPU: People's face models would share the CPU with the password key.
    await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
    // Making one asks Telegram first, which the demo doesn't have: this one is there already.
    const { keys } = await createVaultKeys("correct horse 12");
    await page.evaluate(
      async ({ name, value }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(name);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(new Error("open failed"));
        });
        const tx = db.transaction("meta", "readwrite");
        tx.objectStore("meta").put({ key: "vaultKeys", value });
        await new Promise((resolve) => (tx.oncomplete = resolve));
        db.close();
      },
      { name: DB_NAME, value: keys },
    );
    await page.goto(url("/app/vault"));
    const lock = page.getByRole("button", { name: m["vault.lock"], exact: true });
    for (let time = 0; time < 2; time += 1) {
      await page.getByLabel(m["vault.password"]).fill("correct horse 12");
      await page.getByRole("button", { name: m["vault.unlock"], exact: true }).click();
      // The password key takes a moment on purpose.
      await expect(lock).toBeVisible({ timeout: 15_000 });
      if (time === 0) await lock.click();
    }
  });

  test("a folder on the phone can be renamed", async ({ page, isMobile }) => {
    // Last year: in the first days of January this one has hardly any files yet.
    const year = String(new Date().getUTCFullYear() - 1);
    await page.goto(`${url("/app/files")}?source=phone&path=${year}`);
    await expect(page.getByRole("heading", { level: 1, name: year })).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: m["files.folderMenu"] }).click();
    await page.getByRole("button", { name: m["files.rename"] }).click();
    const dialog = page.getByRole("dialog", { name: m["files.rename"] });
    await dialog.getByRole("textbox", { name: m["files.renameLabel"] }).fill(`Photos ${year}`);
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole("button", { name: m["common.save"] }).click();
    await expect(page.getByRole("heading", { level: 1, name: `Photos ${year}` })).toBeVisible();
    await expect(page).toHaveURL(/path=Photos/);
  });

  test("a folder can go to the disk as a folder or a ZIP, and asks first", async ({ page, isMobile }) => {
    // Last year: in the first days of January this one has hardly any files yet.
    const year = String(new Date().getUTCFullYear() - 1);
    await page.goto(`${url("/app/files")}?source=phone&path=${year}`);
    if (isMobile) await page.getByRole("button", { name: m["files.folderMenu"] }).click();
    await page.getByRole("button", { name: m["files.downloadFolder"] }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: m["restore.choose"] });
    await expect(dialog.getByRole("heading")).toContainText(year);
    await expect(dialog).toContainText(/\d+ files?, /);
    await expect(dialog.getByText(m["restore.choose"], { exact: true })).toBeVisible();
    await expect(dialog.getByText(m["restore.zip"], { exact: true })).toBeVisible();
    // The phone's photos were never in a folder here.
    await expect(dialog.getByText(m["restore.back"], { exact: true })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("a screen you come back to is there at once", async ({ page }) => {
    await page.goto(url("/app/photos"));
    const photo = page.getByRole("button", { name: new RegExp(`^${m["files.open"]}`) }).first();
    await expect(photo).toBeVisible();
    const menu = page
      .getByRole("navigation", { name: m["nav.mobile"] })
      .or(page.getByRole("navigation", { name: m["app.nav"] }));
    await menu.getByRole("link", { name: m["app.files"] }).click();
    await expect(page.getByRole("heading", { level: 1, name: m["files.title"] })).toBeVisible();
    // Counts every loading placeholder that appears from here on.
    await page.evaluate((label) => {
      const w = window as unknown as { seen: number };
      w.seen = 0;
      new MutationObserver(() => {
        if (document.querySelector(`main [role="status"][aria-label="${label}"]`)) w.seen += 1;
      }).observe(document.body, { childList: true, subtree: true });
    }, m["app.loading"]);
    await menu.getByRole("link", { name: m["app.photos"] }).click();
    await expect(photo).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { seen: number }).seen)).toBe(0);
  });

  test("a menu name is white from the first frame, without a dark blink", async ({ page, isMobile }) => {
    test.skip(isMobile, "the sidebar is for desktops");
    await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
    await page.goto(url("/app"));
    const link = page
      .getByRole("navigation", { name: m["app.nav"] })
      .getByRole("link", { name: m["app.albums"] });
    await link.evaluate((el) => {
      const w = window as unknown as { colours: string[] };
      w.colours = [];
      const look = () => {
        if (el.getAttribute("aria-current")) w.colours.push(getComputedStyle(el).color);
        requestAnimationFrame(look);
      };
      look();
    });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await page.waitForFunction(() => (window as unknown as { colours: string[] }).colours.length > 15);
    const colours = await page.evaluate(() => (window as unknown as { colours: string[] }).colours);
    expect(new Set(colours).size).toBe(1);
  });

  test("sending to an app is offered on a phone only", async ({ page, isMobile }) => {
    await page.goto(url("/app/photos"));
    await page
      .getByRole("button", { name: new RegExp(`^${m["files.open"]}`) })
      .first()
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: m["files.share"], exact: true })
      .first()
      .click();
    await expect(page.getByRole("heading", { name: m["share.linkTitle"] })).toBeVisible();
    await expect(page.getByRole("button", { name: m["files.sendTo"] })).toHaveCount(isMobile ? 1 : 0);
  });

  test("clearing previews asks first", async ({ page }) => {
    await page.goto(url("/app/settings"));
    await page.getByRole("button", { name: m["settings.clearThumbs"] }).click();
    const dialog = page.getByRole("dialog", { name: m["settings.clearThumbsTitle"] });
    expect(await axe(page)).toEqual([]);
    await dialog.getByRole("button", { name: m["settings.clearThumbsYes"] }).click();
    await expect(page.getByText(m["settings.cleared"])).toBeVisible();
    await expect(dialog).toBeHidden();
  });
});
