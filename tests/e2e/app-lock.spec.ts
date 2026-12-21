import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** The app lock: on in Settings, asked for at the next start, and wrong PINs slow down. */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");

const settings = () => {
  const path = localePath(locale, "/app/settings");
  return path.endsWith("/") ? path : `${path}/`;
};
const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help}`);
};

test("a PIN locks Shinduk until it is entered", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDemoLibrary(page);
  await page.goto(settings());

  await page.getByRole("button", { name: m["appLock.on"] }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(m["appLock.new"]).fill("2580");
  await dialog.getByLabel(m["appLock.repeat"]).fill("2581");
  await dialog.getByRole("button", { name: m["appLock.save"] }).click();
  await expect(dialog.getByRole("alert")).toHaveText(m["appLock.different"]);
  await dialog.getByLabel(m["appLock.repeat"]).fill("2580");
  await dialog.getByRole("button", { name: m["appLock.save"] }).click();
  await expect(page.getByRole("button", { name: m["appLock.now"] })).toBeVisible();

  // At the next start nothing of the library shows before the PIN.
  await page.reload();
  const lock = page.getByRole("dialog", { name: m["appLock.locked"] });
  await expect(lock).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(0);
  expect(await axe(page)).toEqual([]);

  const pin = lock.getByLabel(m["appLock.pin"]);
  await pin.fill("1111");
  await expect(lock.getByRole("alert")).toHaveText(m["appLock.wrong"]);
  // Escape doesn't open it.
  await page.keyboard.press("Escape");
  await expect(lock).toBeVisible();
  // The right number of digits opens it without a button.
  await pin.fill("2580");
  await expect(lock).toBeHidden();
  await expect(page.getByRole("button", { name: m["appLock.now"] })).toBeVisible();

  // Locked again by hand: the screen waits under the lock.
  await page.getByRole("button", { name: m["appLock.now"] }).click();
  await expect(lock).toBeVisible();
  for (const wrong of ["0000", "0001", "0002", "0003"]) {
    await lock.getByLabel(m["appLock.pin"]).fill(wrong);
    await expect(lock.getByRole("alert")).toHaveText(m["appLock.wrong"]);
  }
  await lock.getByLabel(m["appLock.pin"]).fill("0004");
  await expect(lock.getByRole("alert")).toContainText(m["appLock.wait"].split("{")[0] ?? "");
  await expect(lock.getByLabel(m["appLock.pin"])).toBeDisabled();
  // A reload gives no new tries.
  await page.reload();
  await expect(
    page.getByRole("dialog", { name: m["appLock.locked"] }).getByLabel(m["appLock.pin"]),
  ).toBeDisabled();
});

test("the lock turns off with its PIN", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDemoLibrary(page);
  await page.goto(settings());
  await page.getByRole("button", { name: m["appLock.on"] }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(m["appLock.new"]).fill("123456");
  await dialog.getByLabel(m["appLock.repeat"]).fill("123456");
  await dialog.getByRole("button", { name: m["appLock.save"] }).click();

  await page.getByRole("button", { name: m["appLock.off"] }).click();
  await dialog.getByLabel(m["appLock.current"]).fill("654321");
  await dialog.getByRole("button", { name: m["appLock.off"] }).click();
  await expect(dialog.getByRole("alert")).toHaveText(m["appLock.wrong"]);
  await dialog.getByLabel(m["appLock.current"]).fill("123456");
  await dialog.getByRole("button", { name: m["appLock.off"] }).click();
  await expect(page.getByRole("button", { name: m["appLock.on"] })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: m["appLock.on"] })).toBeVisible();
});

test("an iPhone that refuses the passkey says what to change", async ({ browser }) => {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  // Face ID is there, but the app that should keep the passkey says no.
  await page.addInitScript(() => {
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(true);
    navigator.credentials.create = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await openDemoLibrary(page);
  await page.goto(settings());
  await page.getByRole("button", { name: m["appLock.on"] }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(m["appLock.new"]).fill("2580");
  await dialog.getByLabel(m["appLock.repeat"]).fill("2580");
  await dialog.getByRole("button", { name: m["appLock.save"] }).click();

  const toggle = page.getByRole("switch", { name: m["appLock.fingerToggle"] });
  await toggle.click();
  const help = page.getByRole("dialog", { name: m["appLock.passkeyTitle"] });
  await expect(help).toContainText(m["appLock.passkeyStep1"]);
  expect(await axe(page)).toEqual([]);
  // Trying again asks again, and a second no brings the steps back.
  await help.getByRole("button", { name: m["app.retry"] }).click();
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: m["common.close"], exact: true }).first().click();
  await expect(help).toBeHidden();
  await expect(toggle).not.toBeChecked();
  await context.close();
});
