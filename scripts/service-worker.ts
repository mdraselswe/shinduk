/**
 * The last build step in static mode (after csp.ts, which still changes the
 * pages): writes out/sw.js. It names every exported file with a hash of its
 * content, so the whole site works offline after the first visit and an update
 * downloads only the files that changed. The cache version is a hash of them all.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { features, site } from "../src/config/index.ts";
import { privatePathVariants } from "../src/config/locale.ts";
import { ROUTES } from "../src/config/routes.ts";

const OUT = path.resolve("out");
if (site.render !== "static" || !existsSync(OUT) || !features.pwa) process.exit(0);

const SKIP = new Set([
  "sw.js",
  "robots.txt",
  "sitemap.xml",
  "404.html",
  "_headers",
  "_redirects",
  ".htaccess",
]);
const SKIP_DIRS = ["404/", "_not-found/", "shots/", "models/", `${ROUTES.dev.slice(1)}/`];
/**
 * Bigger than this and few people need it (today only the code that opens HEIC
 * photos): not downloaded ahead, but kept from its first use on.
 */
const ON_USE_BYTES = 2 * 1024 * 1024;

const files = (dir: string, base = ""): string[] =>
  readdirSync(dir).flatMap((name) => {
    const rel = base ? `${base}/${name}` : name;
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full, rel) : [rel];
  });

const urlFor = (rel: string) =>
  rel === "index.html"
    ? "/"
    : rel.endsWith("/index.html")
      ? `/${rel.slice(0, -"index.html".length)}`
      : `/${rel}`;

const precache: [url: string, hash: string][] = [];
const onUse: [url: string, hash: string][] = [];
const version = createHash("sha256");
for (const rel of files(OUT).sort()) {
  if (SKIP.has(rel) || SKIP_DIRS.some((d) => rel.startsWith(d))) continue;
  const body = readFileSync(path.join(OUT, rel));
  // Nothing needs an empty file (.gitkeep), and Chromium can wait for ever while putting one in the copy.
  if (body.length === 0) continue;
  // As long as the service worker's own (scripts/sw.template.js → digest).
  const hash = createHash("sha256").update(body).digest("hex").slice(0, 16);
  version.update(rel).update(hash);
  (body.length > ON_USE_BYTES ? onUse : precache).push([urlFor(rel), hash]);
}
const id = version.digest("hex").slice(0, 12);

const sw = readFileSync(path.resolve("scripts/sw.template.js"), "utf8")
  .replace("__VERSION__", id)
  .replace("__PRECACHE__", () => JSON.stringify(precache))
  .replace("__KEPT_ON_USE__", () => JSON.stringify(onUse))
  .replace("__PRIVATE__", JSON.stringify(privatePathVariants()))
  .replace("__SHELL_PRIVATE__", "true");
writeFileSync(path.join(OUT, "sw.js"), sw);
process.stdout.write(
  `service-worker: sw.js precaches ${precache.length} files, ${onUse.length} kept on first use (version ${id})\n`,
);
