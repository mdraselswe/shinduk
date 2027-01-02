import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { publicEnv } from "../../src/config/env.ts";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { newId, newKey, newSecret, viewFragment } from "../../src/features/drops/drop-link.ts";
import { encryptBytes, encryptJson, fromBase64Url, importRawKey, toBase64Url } from "../../src/lib/crypto.ts";

/**
 * A public link to a folder of 120 photos: every small picture shows, and they
 * come in a few requests, since the relay may take only so many a day
 * (docs/adr/0014). The relay is played by this test.
 */
const PHOTOS = 120;
const relay = publicEnv.NEXT_PUBLIC_RELAY_URL;
test.skip(!relay, "the build has no relay");
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

test("a folder's small pictures come many at a time", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const ownerKey = newKey();
  const key = await importRawKey(fromBase64Url(ownerKey));
  const picture = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#2c5d63" } })
    .jpeg()
    .toBuffer();
  const sealed = toBase64Url(await encryptBytes(new Uint8Array(picture), key));
  const files = await Promise.all(
    Array.from({ length: PHOTOS }, async (_, i) => ({
      id: newId(),
      guestId: "owner",
      meta: await encryptJson({ n: `photo-${String(i)}.jpg`, p: "", t: "image/jpeg", s: 9, m: 1 }, key),
      size: 9,
      pieces: [],
      hasThumb: true,
      createdAt: 1_800_000_000_000 - i,
    })),
  );
  const view = { dropId: newId(), viewId: newId(), token: newSecret(), key: fromBase64Url(newKey()) };
  const bundle = await encryptJson(
    { folder: "Wedding", owner: "Nadia", keys: { owner: ownerKey } },
    await importRawKey(view.key),
  );

  const asked: string[][] = [];
  let others = 0;
  await page.route(`${String(relay)}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/me"))
      return route.fulfill({
        json: { owner: false, view: true, bundle, expiresAt: Date.now() + 86_400_000, faces: false },
        headers: CORS,
      });
    if (path.endsWith("/files")) return route.fulfill({ json: { files, folders: [] }, headers: CORS });
    if (path.endsWith("/thumbs")) {
      const { ids } = request.postDataJSON() as { ids: string[] };
      asked.push(ids);
      return route.fulfill({
        body: ids.map((id) => `${id} ${sealed}\n`).join(""),
        contentType: "text/plain",
        headers: CORS,
      });
    }
    others += 1;
    return route.fulfill({ status: 404, json: { error: "not_found" }, headers: CORS });
  });

  const p = localePath(site.i18n.defaultLocale, "/g");
  await page.goto(`${p.endsWith("/") ? p : `${p}/`}#${viewFragment(view)}`);
  const tiles = page.getByRole("button", { name: /^photo-\d+\.jpg/ });
  await expect(tiles).toHaveCount(PHOTOS);
  // As a person scrolls: every tile gets its picture.
  for (let i = 0; i < PHOTOS; i += 6) {
    await tiles.nth(i).scrollIntoViewIfNeeded();
    await expect(tiles.nth(i).locator("img")).toBeVisible();
  }
  await tiles.last().scrollIntoViewIfNeeded();
  await expect(page.locator("button img[src^='blob:']")).toHaveCount(PHOTOS);

  expect(asked.flat()).toHaveLength(PHOTOS);
  expect(new Set(asked.flat()).size).toBe(PHOTOS);
  expect(asked.length).toBeLessThanOrEqual(4);
  expect(others).toBe(0);
});
