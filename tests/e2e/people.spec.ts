import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/**
 * People, end to end in a real browser: the face models load in the worker,
 * faces are found in thumbnails, and the same face in two photos becomes one
 * person who can be named. The faces come from the Human library's own sample
 * picture (MIT), so no one's private photos are used.
 */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale];
if (!m) throw new Error(`No messages for ${locale}`);
const url = (route: string) => {
  const p = localePath(locale, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const SAMPLE = "node_modules/@vladmandic/human/assets/samples.jpg";

/** One photo from the strip along the top of the sample picture, as a thumbnail. */
async function thumb(left: number, width: number, flip = false): Promise<string> {
  let img = sharp(readFileSync(SAMPLE)).extract({ left, top: 0, width, height: 158 }).resize({ width: 320 });
  if (flip) img = img.flop();
  return (await img.jpeg({ quality: 85 }).toBuffer()).toString("base64");
}

test("faces in photos are grouped into people, who can be named", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "WebGL in workers is checked in Chromium");
  test.setTimeout(180_000);
  // People stays off until the faces are in place, so the landscapes are not looked at first.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("people-seeded"))
      localStorage.setItem("shinduk.people", JSON.stringify("off"));
  });
  await openDemoLibrary(page);

  const pictures = [await thumb(326, 211), await thumb(326, 211, true), await thumb(165, 145)];
  await page.evaluate(
    async ({ name, pictures }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(new Error("open failed"));
      });
      const files = await new Promise<
        { id: string; kind: string; date: number; vault: boolean; trashedAt: number | null }[]
      >((resolve) => {
        const req = db.transaction("files").objectStore("files").getAll();
        req.onsuccess = () => resolve(req.result as never);
      });
      const newest = files
        .filter((f) => f.kind === "photo" && !f.vault && !f.trashedAt)
        .sort((a, b) => b.date - a.date)
        .slice(0, pictures.length);
      const tx = db.transaction("thumbs", "readwrite");
      newest.forEach((f, i) => {
        const b64 = pictures[i] ?? "";
        const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/jpeg" });
        tx.objectStore("thumbs").put({ fileId: f.id, blob, at: Date.now() });
      });
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve();
      });
      db.close();
      sessionStorage.setItem("people-seeded", "1");
      localStorage.setItem("shinduk.people", JSON.stringify("on"));
    },
    { name: DB_NAME, pictures },
  );

  await page.goto(url("/app/people"));
  await expect(page.getByRole("heading", { level: 1, name: m["people.title"] })).toBeVisible();
  // The models load and the newest photos are looked at first.
  const person = page.getByRole("link", {
    name: new RegExp(
      `${m["people.unnamed"]}.*${m["people.photos"].replace("{count} {count|photo|photos}", "2 photos")}`,
    ),
  });
  await expect(person).toHaveCount(1, { timeout: 150_000 });
  expect(
    await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze()
      .then((r) => r.violations.map((v) => v.id)),
  ).toEqual([]);

  await person.click();
  await expect(page.getByRole("heading", { level: 1, name: m["people.unnamedTitle"] })).toBeVisible();
  await page.getByRole("button", { name: m["people.name"] }).first().click();
  const dialog = page.getByRole("dialog", { name: m["people.name"] });
  await dialog.getByRole("textbox", { name: m["people.nameLabel"] }).fill("Sample");
  await dialog.getByRole("button", { name: m["common.save"] }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sample" })).toBeVisible();

  await page.getByRole("button", { name: m["people.share"] }).click();
  const sharing = page.getByRole("dialog", { name: m["share.title"].replace("{name}", "Sample") });
  await expect(sharing).toContainText("ZIP");
  await page.keyboard.press("Escape");
  await expect(sharing).toBeHidden();

  // The Photos screen shows them in its People row.
  await page.goto(url("/app/photos"));
  await expect(
    page.getByRole("region", { name: m["people.title"] }).getByRole("link", { name: "Sample" }),
  ).toBeVisible();
});
