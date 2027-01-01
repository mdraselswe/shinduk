import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { site } from "../../src/config/index.ts";
import { localePath } from "../../src/config/locale.ts";
import { CATALOGUE } from "../../src/i18n/messages/index.ts";
import { openDemoLibrary } from "./support/demo-library.ts";

/** Papers from the Android app's scanner and share sheet: a stand-in for Bridge.kt answers (docs/apps.md). */
const locale = site.i18n.defaultLocale;
const m = CATALOGUE[locale] ?? CATALOGUE.en;
if (!m) throw new Error("No messages");

const uploadPath = `${localePath(locale, "/app/upload").replace(/\/$/, "")}/`;

interface Phone {
  scanner: boolean;
  /** In the inbox when the app opens. */
  waiting: string[];
}

async function asPhone(page: Page, phone: Phone) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((phone: Phone) => {
    const entry = (doc: string) => ({
      doc,
      name: doc.startsWith("share")
        ? `letter-${doc.slice(-3)}.pdf`
        : doc.endsWith("pdf")
          ? "scan.pdf"
          : "1.jpg",
      type: doc.endsWith("pdf") || doc.startsWith("share") ? "application/pdf" : "image/jpeg",
      size: 64,
      modified: 1_700_000_000_000,
      dir: false,
    });
    let inbox = phone.waiting.map(entry);
    const dropped: string[] = [];
    const port = {
      onmessage: null as ((event: { data: string | ArrayBuffer }) => void) | null,
      postMessage(message: string) {
        const { id, call, args } = JSON.parse(message) as {
          id: number;
          call: string;
          args: { docs: string[]; length: number };
        };
        const say = (data: string | ArrayBuffer) => setTimeout(() => port.onmessage?.({ data }));
        if (call === "read") {
          const out = new Uint8Array(4 + Math.min(args.length, 64)).fill(65, 4);
          new DataView(out.buffer).setInt32(0, id);
          return say(out.buffer);
        }
        let result: unknown = null;
        if (call === "hello") result = { version: 1000, unrestricted: true };
        if (call === "canScan") result = phone.scanner;
        if (call === "inbox") result = inbox;
        if (call === "dropInbox") {
          dropped.push(...args.docs);
          inbox = inbox.filter((f) => !args.docs.includes(f.doc));
        }
        if (call === "scan") {
          inbox = ["scan-5-000", "scan-5-001", "scan-5-pdf"].map(entry);
          result = true;
        }
        say(JSON.stringify({ id, result }));
        if (call === "scan") say(JSON.stringify({ event: "inbox" }));
      },
    };
    Object.assign(window, { shindukAndroid: port, droppedFiles: dropped });
  }, phone);
  await openDemoLibrary(page, { empty: true });
  await page.goto(uploadPath);
}

const dropped = (page: Page) =>
  page.evaluate(() => [...(window as unknown as { droppedFiles: string[] }).droppedFiles].sort());

async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test("a scan is named and goes into the queue as one PDF", async ({ page }) => {
  await asPhone(page, { scanner: true, waiting: [] });
  await page.getByRole("button", { name: m["scan.row"] }).click();
  // Before the first scan: what Google gets.
  const notice = page.getByRole("dialog", { name: m["scan.row"] });
  await expect(notice.getByText(m["scan.google"])).toBeVisible();
  await accessible(page);
  await notice.getByRole("button", { name: m["scan.open"] }).click();

  const save = page.getByRole("dialog", { name: m["scan.saveTitle"] });
  await expect(save).toBeVisible();
  await accessible(page);
  await save.getByLabel(m["scan.nameLabel"], { exact: true }).fill("Land deed");
  await save.getByRole("button", { name: m["common.save"], exact: true }).click();
  await expect(save).toBeHidden();
  await expect(page.getByText("Land deed.pdf").first()).toBeVisible();
  // The pages aren't needed next to the PDF, which stays until it is sent.
  await expect.poll(() => dropped(page)).toEqual(["scan-5-000", "scan-5-001"]);

  // Told once; the next time the scanner opens at once.
  await page.getByRole("button", { name: m["scan.row"] }).click();
  await expect(page.getByText(m["scan.google"])).toHaveCount(0);
});

test("files shared while the app was closed are asked about, and can be refused", async ({ page }) => {
  await asPhone(page, { scanner: false, waiting: ["share-1-000", "share-1-001"] });
  const save = page.getByRole("dialog", { name: m["scan.sharedTitle"] });
  await expect(save.getByText("letter-000.pdf")).toBeVisible();
  await expect(save.getByText(m["scan.noVault"])).toBeVisible();
  await accessible(page);
  await save.getByRole("button", { name: m["scan.discard"] }).click();
  await expect(save).toBeHidden();
  expect(await dropped(page)).toEqual(["share-1-000", "share-1-001"]);

  // No scanner here: how to do it with another app.
  await page.getByRole("button", { name: m["scan.row"] }).click();
  await expect(page.getByRole("dialog").getByText(m["scan.share2"])).toBeVisible();
  await accessible(page);
});

test("shared files go into the queue", async ({ page }) => {
  await asPhone(page, { scanner: false, waiting: ["share-1-000"] });
  const save = page.getByRole("dialog", { name: m["scan.sharedTitle"] });
  await save.getByRole("button", { name: m["common.save"], exact: true }).click();
  await expect(save).toBeHidden();
  await expect(page.getByText("letter-000.pdf").first()).toBeVisible();
  // Not asked about again while it waits to be sent.
  await page.reload();
  await expect(page.getByText("letter-000.pdf").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the words in a picture are read on the device", async ({ page }) => {
  test.setTimeout(120_000);
  await openDemoLibrary(page, { empty: true });
  await page.goto(uploadPath);
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!/^(blob|data):/.test(r.url()) && !r.url().startsWith(new URL(page.url()).origin))
      outside.push(r.url());
  });
  // The reader as the app starts it, with the page's own security policy.
  const text = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 200 });
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, 900, 200);
    context.fillStyle = "black";
    context.font = "64px sans-serif";
    context.fillText("Invoice number 4821", 40, 120);
    const worker = new Worker("/models/ocr/worker.min.js");
    let n = 0;
    const ask = (action: string, payload: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const jobId = String(n++);
        const hear = ({ data }: MessageEvent<{ jobId: string; status: string; data: unknown }>) => {
          if (data.jobId !== jobId || data.status === "progress") return;
          worker.removeEventListener("message", hear);
          if (data.status === "resolve") resolve(data.data);
          else reject(new Error(String(data.data)));
        };
        worker.addEventListener("message", hear);
        worker.postMessage({ workerId: "w", jobId, action, payload });
      });
    const place = new URL("/models/ocr", location.origin).href;
    await ask("load", { options: { lstmOnly: true, corePath: place, logging: false } });
    await ask("loadLanguage", {
      langs: ["ben", "eng"],
      options: { langPath: place, gzip: false, cacheMethod: "none", lstmOnly: true },
    });
    await ask("initialize", { langs: ["ben", "eng"], oem: 1, config: {} });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!blob) throw new Error("no picture");
    const image = new Uint8Array(await blob.arrayBuffer());
    const result = (await ask("recognize", { image, options: {}, output: { text: true } })) as {
      text: string;
    };
    worker.terminate();
    return result.text;
  });
  expect(text).toContain("Invoice number 4821");
  expect(outside.filter((url) => !url.includes("telegram.org"))).toEqual([]);
});

test.describe("on an iPhone", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  test("says how to scan with the Files app", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openDemoLibrary(page, { empty: true });
    await page.goto(uploadPath);
    await page.getByRole("button", { name: m["scan.row"] }).click();
    await expect(page.getByRole("dialog").getByText(m["scan.ios2"])).toBeVisible();
    await accessible(page);
  });
});
