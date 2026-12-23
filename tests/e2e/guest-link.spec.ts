import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { publicEnv } from "../../src/config/env.ts";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { guestFragment, newId, newKey, newSecret, viewFragment } from "../../src/features/drops/drop-link.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { encryptBlob, encryptJson, fromBase64Url, importRawKey } from "../../src/lib/crypto.ts";

/** The page guest and public links open, with a relay that this test plays. */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");
const guestPage = (fragment: string) => {
  const p = localePath(locale, "/g");
  return `${p.endsWith("/") ? p : `${p}/`}#${fragment}`;
};
// A 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

const relay = publicEnv.NEXT_PUBLIC_RELAY_URL;
test.skip(!relay, "the build has no relay");

/** One photo in the folder "Trip", stored as an earlier version wrote it ("Trip/"). */
async function folder(page: Page) {
  const fileKey = fromBase64Url(newKey());
  const key = await importRawKey(fileKey);
  const cipher = Buffer.from(await new Response(encryptBlob(new Blob([PNG]), key)).arrayBuffer());
  const meta = await encryptJson({ n: "beach.png", p: "Trip/", t: "image/png", s: PNG.length, m: 1 }, key);
  const guestId = newId();
  const files = [
    {
      id: newId(),
      guestId,
      meta,
      size: cipher.length,
      pieces: [{ piece: "p1", offset: 0, length: cipher.length }],
      hasThumb: false,
      createdAt: Date.now(),
    },
  ];
  const viewKey = fromBase64Url(newKey());
  const expiresAt = Date.now() + 86_400_000;
  const welcome = { folder: "Wedding", owner: "Nadia" };
  const bundle = await encryptJson(
    { ...welcome, keys: { [guestId]: Buffer.from(fileKey).toString("base64url") } },
    await importRawKey(viewKey),
  );
  const sealed = await encryptJson(welcome, key);

  await page.route(`${String(relay)}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(request.url()).pathname;
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    if (path.endsWith("/me"))
      return json(
        request.headers()["x-view"]
          ? { owner: false, view: true, bundle, expiresAt }
          : { owner: false, welcome: sealed, expiresAt, quota: 1e9, used: cipher.length },
      );
    if (path.endsWith("/files")) return json({ files, folders: [] });
    if (path.endsWith("/pieces/p1"))
      return route.fulfill({ body: cipher, contentType: "application/octet-stream", headers: CORS });
    return route.fulfill({ status: 404, json: { error: "not_found" }, headers: CORS });
  });

  const dropId = newId();
  return {
    upload: guestFragment({ dropId, guestId, token: newSecret(), key: fileKey }),
    view: viewFragment({ dropId, viewId: newId(), token: newSecret(), key: viewKey }),
  };
}

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  return violations.map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(" ") ?? ""})`);
};

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("a photo opens as a preview, with its own download button", async ({ page }) => {
  const links = await folder(page);
  await page.goto(guestPage(links.upload));
  await expect(page.getByRole("heading", { name: "Wedding" })).toBeVisible();
  await expect(page.getByRole("button", { name: m["drops.upload"] })).toBeVisible();
  await page.getByRole("button", { name: "Trip", exact: true }).click();
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  await page.getByRole("button", { name: /^beach\.png/ }).click();
  const viewer = page.getByRole("dialog", { name: "beach.png" });
  await expect(viewer.getByRole("img", { name: "beach.png" })).toBeVisible();
  expect(downloads).toBe(0);
  expect(await axe(page)).toEqual([]);
  const saved = page.waitForEvent("download");
  await viewer.getByRole("button", { name: m["files.download"] }).click();
  expect((await saved).suggestedFilename()).toBe("beach.png");
});

test("a public link shows the files but offers no upload or delete", async ({ page }) => {
  const links = await folder(page);
  await page.goto(guestPage(links.view));
  await expect(page.getByText(m["guest.viewOnly"])).toBeVisible();
  await expect(page.getByRole("button", { name: m["drops.upload"] })).toHaveCount(0);
  await expect(page.getByRole("button", { name: m["drops.newFolder"] })).toHaveCount(0);
  await page.getByRole("button", { name: "Trip", exact: true }).click();
  await page.getByRole("button", { name: `${m["common.more"]}: beach.png` }).click();
  await expect(page.getByText(m["files.download"], { exact: true })).toBeVisible();
  await expect(page.getByText(m["common.delete"], { exact: true })).toHaveCount(0);
});
