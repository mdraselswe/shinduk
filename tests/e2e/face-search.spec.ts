import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { publicEnv } from "../../src/config/env.ts";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { newId, newKey, newSecret, viewFragment } from "../../src/features/drops/drop-link.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { encryptBlob, encryptJson, fromBase64Url, importRawKey } from "../../src/lib/crypto.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/**
 * Selfie search, end to end in a real browser with the real face models: the
 * owner's page reads the faces of a public link's photos and saves them
 * encrypted; a guest's selfie then finds their photo, and only theirs. The
 * relay is played by this test. The face comes from the Human library's own
 * sample picture (MIT), so no one's private photos are used.
 */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");
const url = (route: string) => {
  const p = localePath(locale, route);
  return p.endsWith("/") ? p : `${p}/`;
};
const SAMPLE = "node_modules/@vladmandic/human/assets/samples.jpg";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};
const relay = publicEnv.NEXT_PUBLIC_RELAY_URL;
test.skip(!relay, "the build has no relay");

/** A large photo of the face in the sample picture's strip, as an event photo or a selfie. */
async function portrait(flip = false): Promise<Buffer> {
  let img = sharp(readFileSync(SAMPLE))
    .extract({ left: 326, top: 0, width: 211, height: 158 })
    .resize({ width: 1200 });
  if (flip) img = img.flop();
  return img.jpeg({ quality: 88 }).toBuffer();
}

/** A photo with nobody in it. */
const sea = () =>
  sharp({ create: { width: 1200, height: 800, channels: 3, background: "#2c5d63" } })
    .jpeg()
    .toBuffer();

const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze()).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

test("a guest finds their own photos with a selfie", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium", "WebGL in workers is checked in Chromium");
  // The models take a whole processor in a test browser: once is enough, or the other tests starve.
  test.skip(isMobile, "the same code as on the desktop");
  test.setTimeout(420_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("shinduk.people", JSON.stringify("off")));
  await openDemoLibrary(page);

  const ownerKey = newKey();
  const key = await importRawKey(fromBase64Url(ownerKey));
  const files: Record<string, unknown>[] = [];
  const pieces = new Map<string, Buffer>();
  for (const [name, bytes] of [
    ["friends.jpg", await portrait()],
    ["sea.jpg", await sea()],
  ] as const) {
    const cipher = Buffer.from(
      await new Response(encryptBlob(new Blob([new Uint8Array(bytes)]), key)).arrayBuffer(),
    );
    const piece = `piece-${name}`;
    pieces.set(piece, cipher);
    files.push({
      id: newId(),
      guestId: "owner",
      meta: await encryptJson({ n: name, p: "", t: "image/jpeg", s: bytes.length, m: 1 }, key),
      size: cipher.length,
      pieces: [{ piece, offset: 0, length: cipher.length }],
      hasThumb: false,
      createdAt: Date.now(),
    });
  }
  const dropId = newId();
  const view = { id: newId(), token: newSecret(), key: newKey(), senders: ["owner"] };
  const expiresAt = Date.now() + 86_400_000;
  const bundle = await encryptJson(
    { folder: "Wedding", owner: "Nadia", keys: { owner: ownerKey } },
    await importRawKey(fromBase64Url(view.key)),
  );

  /** What the owner's page saved: the face index, encrypted. */
  let faces: Buffer | null = null;
  await page.route(`${String(relay)}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(request.url()).pathname;
    const json = (body: unknown) => route.fulfill({ json: body, headers: CORS });
    const bytes = (body: Buffer) =>
      route.fulfill({ body, contentType: "application/octet-stream", headers: CORS });
    const missing = () => route.fulfill({ status: 404, json: { error: "not_found" }, headers: CORS });
    if (path.endsWith("/faces")) {
      if (request.method() === "PUT") {
        faces = request.postDataBuffer();
        return json({ ok: true });
      }
      return faces ? bytes(faces) : missing();
    }
    if (path.endsWith(`/views/${view.id}`)) return json({ faces: faces !== null });
    if (path.endsWith("/me"))
      return json({ owner: false, view: true, bundle, expiresAt, faces: faces !== null });
    if (path.endsWith("/files")) return json({ files, folders: [] });
    const piece = pieces.get(decodeURIComponent(path.split("/pieces/")[1] ?? ""));
    return piece ? bytes(piece) : missing();
  });

  await page.evaluate(
    async ({ name, drop }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(new Error("open failed"));
      });
      const tx = db.transaction("drops", "readwrite");
      tx.objectStore("drops").put(drop);
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve();
      });
      db.close();
    },
    {
      name: DB_NAME,
      drop: {
        id: dropId,
        name: "Wedding",
        chatId: -1001,
        ownerSecret: newSecret(),
        ownerKey,
        createdAt: Date.now(),
        guests: [],
        views: [{ ...view, faces: true, expiresAt, hasPassword: false, createdAt: Date.now() }],
      },
    },
  );

  // The owner opens the folder: the faces are read and saved.
  await page.goto(url("/app/drops"));
  await page.getByRole("button", { name: /Wedding/ }).click();
  await expect.poll(() => faces !== null, { timeout: 300_000 }).toBe(true);
  await page
    .getByRole("button", { name: m["drops.qr"].replace("{name}", m["drops.publicEverything"]) })
    .click();
  await expect(page.getByRole("dialog", { name: m["drops.qrTitle"] })).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // A guest opens the public link and shows their face.
  const fragment = viewFragment({ dropId, viewId: view.id, token: view.token, key: fromBase64Url(view.key) });
  await page.goto(`${url("/g")}#${fragment}`);
  await expect(page.getByRole("button", { name: /^sea\.jpg/ })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: m["faceSearch.choose"] }).click();
  await (
    await chooser
  ).setFiles({ name: "selfie.jpg", mimeType: "image/jpeg", buffer: await portrait(true) });
  await expect(page.getByRole("button", { name: m["faceSearch.all"] })).toBeVisible({ timeout: 150_000 });
  await expect(page.getByRole("button", { name: /^friends\.jpg/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^sea\.jpg/ })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  await page.getByRole("button", { name: m["faceSearch.all"] }).click();
  await expect(page.getByRole("button", { name: /^sea\.jpg/ })).toBeVisible();
});
