import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { DB_NAME, openDemoLibrary } from "./support/demo-library.ts";

/** Folders of the browser's own kind (its private storage), given out by a stand-in for the folder window. */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");

const FOLDERS = 100;

/** The folder window answers with the folder at this path. */
const nextPick = (page: Page, path: string) =>
  page.evaluate((path) => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => {
        let dir = await navigator.storage.getDirectory();
        for (const name of path.split("/")) dir = await dir.getDirectoryHandle(name);
        return dir;
      },
    });
  }, path);

const queued = (page: Page) =>
  page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(new Error("open failed"));
    });
    const all = <T>(store: string) =>
      new Promise<T[]>((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>;
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error("read failed"));
      });
    const queue = await all<{ path: string }>("queue");
    const sources = await all<{ label: string }>("sources");
    db.close();
    return { paths: queue.map((q) => q.path).sort(), sources: sources.map((s) => s.label) };
  }, DB_NAME);

test("a folder with 100 folders is added in one go, each of them once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDemoLibrary(page, { empty: true });
  const path = localePath(locale, "/app/upload");
  await page.goto(path.endsWith("/") ? path : `${path}/`);
  await page.evaluate(async (count) => {
    const root = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("Clients", { create: true });
    for (let i = 1; i <= count; i += 1) {
      const dir = await root.getDirectoryHandle(`Client ${String(i)}`, { create: true });
      const file = await (await dir.getFileHandle("bill.txt", { create: true })).createWritable();
      await file.write(`bill ${String(i)}`);
      await file.close();
    }
  }, FOLDERS);
  const dialog = page.getByRole("dialog");
  const addFolder = page.getByRole("button", { name: new RegExp(`^${m["upload.addFolder"]}`) });

  // One of them is backed up on its own before the rest.
  await nextPick(page, "Clients/Client 7");
  await addFolder.click();
  await expect.poll(async () => (await queued(page)).paths, { timeout: 40_000 }).toEqual(["bill.txt"]);

  await nextPick(page, "Clients");
  await addFolder.click();
  await expect(dialog.getByRole("checkbox")).toHaveCount(FOLDERS + 1);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await expect(dialog.getByRole("checkbox", { name: /^Client 7\b/ })).toBeDisabled();
  await dialog.getByRole("checkbox", { name: "Client 3", exact: true }).click();
  await dialog.getByRole("button", { name: m["folders.start"], exact: true }).click();
  await expect.poll(async () => (await queued(page)).paths.length, { timeout: 40_000 }).toBe(FOLDERS - 1);
  const { paths, sources } = await queued(page);
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths).not.toContain("Client 3/bill.txt");
  expect(paths).not.toContain("Client 7/bill.txt");
  expect(sources.sort()).toEqual(["Client 7", "Clients"]);

  // Chosen again: nothing twice, and what was left out is remembered.
  await addFolder.click();
  await expect(dialog.getByRole("checkbox", { name: "Client 3", exact: true })).not.toBeChecked();
  await dialog.getByRole("button", { name: m["folders.start"], exact: true }).click();
  await expect(page.getByText(m["upload.nothingNew"], { exact: true }).first()).toBeVisible();
  expect((await queued(page)).paths).toEqual(paths);
});
