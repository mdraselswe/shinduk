import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** The page inside the Android app: a stand-in for Bridge.kt answers its calls (docs/apps.md). */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");

const calls = "androidCalls";

test("the Android app's folders go into the queue and keep their access", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((calls) => {
    const entry = { type: "application/pdf", size: 1000, modified: 1_700_000_000_000 };
    const log: { call: string; args: Record<string, unknown> }[] = [];
    let unrestricted = false;
    const answer = (call: string, args: Record<string, unknown>): unknown => {
      if (call === "hello") return { version: 1000, unrestricted };
      if (call === "unrestrict") return (unrestricted = true);
      if (call === "pickFolder") return { tree: "content://tree", doc: "papers", name: "Papers" };
      if (call === "allowed") return true;
      if (call === "list")
        return args.doc === "papers"
          ? [
              { ...entry, doc: "a", name: "letter.pdf", dir: false },
              { ...entry, doc: "sub", name: "Bills", dir: true },
            ]
          : [{ ...entry, doc: "b", name: "power.pdf", dir: false }];
      return null;
    };
    const port = {
      onmessage: null as ((event: { data: string }) => void) | null,
      postMessage(message: string) {
        const { id, call, args } = JSON.parse(message) as {
          id: number;
          call: string;
          args: Record<string, unknown>;
        };
        log.push({ call, args });
        setTimeout(() => port.onmessage?.({ data: JSON.stringify({ id, result: answer(call, args) }) }));
      },
    };
    Object.assign(window, { shindukAndroid: port, [calls]: log });
  }, calls);
  await openDemoLibrary(page, { empty: true });
  const path = localePath(locale, "/app/upload");
  await page.goto(path.endsWith("/") ? path : `${path}/`);

  // Leave to run in the background is asked for once.
  await expect(page.getByText(m["deviceApp.background"])).toBeVisible();
  await page.getByRole("button", { name: m["deviceApp.allow"], exact: true }).click();
  await expect(page.getByText(m["deviceApp.background"])).toBeHidden();

  await page.getByText(m["upload.addFolder"], { exact: true }).click();
  await expect(page.getByText("letter.pdf").first()).toBeVisible();
  await expect(page.getByText("power.pdf").first()).toBeVisible();

  // The notification's words reach the phone.
  await expect
    .poll(() =>
      page.evaluate((calls) => {
        const log = (window as unknown as Record<string, { call: string; args: { text?: string } }[]>)[calls];
        return log?.some((entry) => entry.call === "status" && entry.args.text);
      }, calls),
    )
    .toBe(true);

  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  // After a restart the stored folder is read again, without asking.
  await page.reload();
  await expect(page.getByText("Papers").first()).toBeVisible();
  await expect(page.getByText(m["upload.source.permission"], { exact: true })).toHaveCount(0);

  // Space on the phone: nothing is offered for deleting before it is backed up.
  await page
    .getByRole("button", { name: /Papers/ })
    .first()
    .click();
  await page.getByRole("button", { name: m["free.titlePhone"], exact: true }).click();
  const free = page.getByRole("dialog", { name: m["free.titlePhone"] });
  await expect(free.getByText(m["free.none"], { exact: true })).toBeVisible();
  await expect(free.getByRole("switch", { name: m["free.keepFavorites"] })).toBeChecked();
  await expect(free.getByRole("button", { name: /Delete 0/ })).toBeDisabled();
  const again = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(again.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
