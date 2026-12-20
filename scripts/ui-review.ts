/**
 * Takes a screenshot of every screen with a demo library (no Telegram needed), to
 * review a design change by eye:
 *   pnpm build && pnpm start   (in another terminal)
 *   node scripts/ui-review.ts <folder> [--base http://localhost:3000] [--prefix /bn] [--only photos,files]
 *                             [--view mobile|desktop|tablet|small] [--theme light|dark]
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { en } from "../src/i18n/messages/en.ts";
import { DB_NAME, openDemoLibrary } from "../tests/e2e/support/demo-library.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const out = path.resolve(args[0] ?? "test-results/ui-review");
const baseURL = flag("base") ?? "http://localhost:3000";
const prefix = flag("prefix") ?? "";
const only = flag("only")?.split(",");

const VIEWS = {
  mobile: { width: 390, height: 844, mobile: true },
  small: { width: 360, height: 640, mobile: true },
  tablet: { width: 820, height: 1100, mobile: true },
  desktop: { width: 1440, height: 900, mobile: false },
};
const SCREENS: Record<string, string> = {
  home: "/app/",
  photos: "/app/photos/",
  files: "/app/files/",
  folder: "/app/files/?source=docs",
  upload: "/app/upload/",
  vault: "/app/vault/",
  shares: "/app/shares/",
  trash: "/app/trash/",
  settings: "/app/settings/",
  albums: "/app/albums/",
  album: "/app/albums/?id=a0",
  people: "/app/people/",
};

/** Public pages, taken whole; no library needed. */
const PUBLIC: Record<string, string> = { landing: "/", privacy: "/privacy/", signin: "/app/" };

/** Things that open on a screen: where, and how (English texts). */
const OPENED: Record<string, [string, (page: Page, mobile: boolean) => Promise<void>]> = {
  more: [
    "/app/",
    async (page, mobile) => {
      if (mobile) await page.getByRole("button", { name: en["app.more"], exact: true }).click();
      else await page.keyboard.press("Control+k");
    },
  ],
  albumshare: [
    "/app/albums/?id=a0",
    async (page) => {
      await page.getByRole("button", { name: "Share this album" }).click();
    },
  ],
  hideperson: [
    "/app/people/?id=p0",
    async (page) => {
      await page.getByRole("button", { name: en["common.more"], exact: true }).first().click();
      await page.getByText("Hide this person").click();
    },
  ],
  viewer: [
    "/app/photos/",
    async (page) => {
      await page
        .getByRole("button", { name: new RegExp(`^${en["files.open"]}: IMG`) })
        .nth(1)
        .click();
    },
  ],
  menu: [
    "/app/files/?source=docs",
    async (page) => {
      const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /pdf/ }) });
      await row.first().hover();
      await row
        .first()
        .getByRole("button", { name: new RegExp(`^${en["common.more"]}`) })
        .click();
    },
  ],
  selection: [
    "/app/files/?source=docs",
    async (page, mobile) => {
      const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /pdf/ }) });
      if (mobile) {
        await row
          .first()
          .getByRole("button", { name: new RegExp(`^${en["common.more"]}`) })
          .click();
        await page.getByRole("dialog").getByRole("button", { name: en["files.selectOne"] }).click();
      } else {
        await row.first().hover();
        await row.first().getByRole("checkbox").click();
      }
    },
  ],
};

/** Albums and people beside the demo library, so those screens are not empty. */
async function addAlbumsAndPeople(page: Page) {
  await page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new Error("open failed"));
    });
    const files = await new Promise<{ id: string; kind: string; trashedAt: number | null }[]>((resolve) => {
      const req = db.transaction("files").objectStore("files").getAll();
      req.onsuccess = () => resolve(req.result as never);
    });
    const photos = files.filter((f) => f.kind === "photo" && !f.trashedAt);
    const now = Date.now();
    const tx = db.transaction(["albums", "albumItems", "people", "faces", "faceScans", "meta"], "readwrite");
    ["Cox's Bazar", "Eid 2026", "Family", "Campus"].forEach((title, i) => {
      tx.objectStore("albums").put({ id: `a${String(i)}`, name: title, createdAt: now, updatedAt: now - i });
      for (const f of photos.slice(i * 9, i * 9 + 8 + i * 5))
        tx.objectStore("albumItems").put({ albumId: `a${String(i)}`, fileId: f.id, addedAt: now });
    });
    ["Ammu", "Abbu", "Nadia", null, null, "Tania"].forEach((person, p) => {
      const embedding = new Float32Array(1024);
      embedding[p] = 1;
      const id = `p${String(p)}`;
      const faces = 14 - p * 2;
      for (let i = 0; i < faces; i += 1)
        tx.objectStore("faces").put({
          id: `${id}-${String(i)}`,
          fileId: photos[p + i * 7]?.id ?? "f0",
          personId: id,
          box: [0.25, 0.2, 0.4, 0.4],
          score: 0.95,
          embedding,
          at: now,
        });
      tx.objectStore("people").put({
        id,
        name: person,
        centroid: embedding,
        faces,
        coverFaceId: `${id}-0`,
        hidden: false,
        createdAt: now - p,
      });
    });
    // Already looked at, so the face models do not load.
    for (const f of files) tx.objectStore("faceScans").put({ fileId: f.id, version: 1, faces: 0, at: now });
    tx.objectStore("meta").put({ key: "peopleGrouping", value: 2 });
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
    });
    db.close();
  }, DB_NAME);
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const [view, size] of Object.entries(VIEWS)) {
  if (flag("view") ? flag("view") !== view : view === "small" || view === "tablet") continue;
  for (const theme of ["light", "dark"] as const) {
    if (flag("theme") && flag("theme") !== theme) continue;
    const options = {
      baseURL,
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.mobile ? 2 : 1,
      isMobile: size.mobile,
      hasTouch: size.mobile,
      colorScheme: theme,
      serviceWorkers: "block",
      timezoneId: "Asia/Dhaka",
    } as const;
    const shot = (page: Page, name: string, fullPage = false) =>
      page.screenshot({ path: path.join(out, `${name}-${view}-${theme}.png`), fullPage });
    const wanted = (name: string) => !only || only.includes(name);

    if (Object.keys(PUBLIC).some(wanted)) {
      const context = await browser.newContext({ ...options, reducedMotion: "reduce" });
      const page = await context.newPage();
      for (const [name, url] of Object.entries(PUBLIC)) {
        if (!wanted(name)) continue;
        await page.goto(prefix + url);
        await page.waitForTimeout(1500);
        if (name === "signin")
          await page
            .getByRole("heading", { name: en["signin.title"] })
            .waitFor({ timeout: 20_000 })
            .catch(() => undefined);
        await shot(page, name, name !== "signin");
      }
      await context.close();
    }
    if (![...Object.keys(SCREENS), ...Object.keys(OPENED)].some(wanted)) continue;

    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.on("pageerror", (e) => console.log(`[${view}/${theme}] page error: ${e.message}`));
    await openDemoLibrary(page, { uploading: true });
    await addAlbumsAndPeople(page);
    for (const [name, url] of Object.entries(SCREENS)) {
      if (!wanted(name)) continue;
      await page.goto(prefix + url);
      await page.waitForTimeout(1200);
      await shot(page, name);
    }
    for (const [name, [url, open]] of Object.entries(OPENED)) {
      if (!wanted(name) || prefix) continue;
      await page.goto(url);
      await page.waitForTimeout(1200);
      try {
        await open(page, size.mobile);
        await page.waitForTimeout(700);
        await shot(page, name);
      } catch (e) {
        console.log(
          `[${view}/${theme}] ${name}: ${e instanceof Error ? (e.message.split("\n")[0] ?? "") : "failed"}`,
        );
      }
    }
    await context.close();
  }
}
await browser.close();
