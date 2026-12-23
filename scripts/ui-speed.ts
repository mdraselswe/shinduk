/**
 * Measures how the app feels with a big library (20,000 photos by default) on a
 * slowed-down processor, like a mid-range phone:
 *   node scripts/ui-speed.ts [--base http://localhost:3000] [--prefix /bn] [--media 20000]
 */
import { chromium, type Response } from "@playwright/test";
import { openDemoLibrary } from "../tests/e2e/support/demo-library.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1];
};
const prefix = flag("prefix") ?? "";
const browser = await chromium.launch();
const context = await browser.newContext({
  baseURL: flag("base") ?? "http://localhost:3000",
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  serviceWorkers: "block",
});
const page = await context.newPage();
await openDemoLibrary(page, { media: Number(flag("media") ?? 20_000), thumbs: 2000 });
const cdp = await context.newCDPSession(page);

for (const url of ["/app/", "/app/photos/", "/app/files/"]) {
  let bytes = 0;
  let requests = 0;
  const count = (r: Response) => {
    if (r.request().resourceType() !== "script") return;
    requests += 1;
    void r.body().then(
      (b) => (bytes += b.length),
      () => undefined,
    );
  };
  page.on("response", count);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const start = Date.now();
  await page.goto(prefix + url);
  await page.locator("main h1").first().waitFor();
  const shown = Date.now() - start;
  // What people wait for: a picture that is really drawn, not only the title.
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>("main img")].some(
      (i) => i.complete && i.naturalWidth > 0,
    ),
  );
  const picture = Date.now() - start;
  await page.waitForTimeout(4000);
  page.off("response", count);
  const result = await page.evaluate(async () => {
    const scroller = document.scrollingElement ?? document.documentElement;
    const gaps: number[] = [];
    let last = performance.now();
    await new Promise<void>((done) => {
      let n = 0;
      const step = (t: number) => {
        gaps.push(t - last);
        last = t;
        scroller.scrollTop += 60;
        n += 1;
        if (n < 240) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    gaps.sort((a, b) => a - b);
    const at = (q: number) => Math.round(gaps[Math.floor(gaps.length * q)] ?? 0);
    const slow = gaps.filter((g) => g > 34).length;
    return {
      median: at(0.5),
      p95: at(0.95),
      worst: Math.round(gaps.at(-1) ?? 0),
      slowFrames: `${String(slow)}/${String(gaps.length)}`,
      domNodes: document.querySelectorAll("*").length,
    };
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log(url, {
    shownMs: shown,
    firstPictureMs: picture,
    scripts: requests,
    scriptKB: Math.round(bytes / 1024),
    ...result,
  });
}
await browser.close();
