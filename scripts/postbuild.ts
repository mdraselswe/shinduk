/**
 * Runs after `next build`. In static mode:
 * 1. Flattens prefetch segment files on Windows (Next 16 writes
 *    `about/__next.about/__PAGE__.txt` there, the client asks for
 *    `about/__next.about.__PAGE__.txt`). No-op on Linux/macOS.
 * 2. Moves the default locale to the root: out/bn/about/ → out/about/, so the
 *    default language has no URL prefix (server mode does this with a rewrite;
 *    docs/adr/0004-i18n-routing.md). Other languages stay in out/<locale>/.
 * Then scripts/csp.ts and scripts/service-worker.ts finish the pages.
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { site } from "../src/config/index.ts";
import { DEFAULT_LOCALE, PREFIXED_LOCALES } from "../src/config/locale.ts";

const OUT = path.resolve("out");
if (site.render !== "static" || !existsSync(OUT)) process.exit(0);

function flatten(dir: string, prefix: string, target: string) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) flatten(full, `${prefix}.${name}`, target);
    else renameSync(full, path.join(target, `${prefix}.${name}`));
  }
  rmdirSync(dir);
}

function fixSegments(dir: string) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    if (name.startsWith("__next.")) flatten(full, name, dir);
    else if (name !== "_next") fixSegments(full);
  }
}
fixSegments(OUT);

/** Moves everything in `from` into `to`, merging folders; files from `from` win. */
function moveInto(from: string, to: string) {
  for (const name of readdirSync(from)) {
    const src = path.join(from, name);
    const dest = path.join(to, name);
    if (statSync(src).isDirectory() && existsSync(dest) && statSync(dest).isDirectory()) {
      moveInto(src, dest);
    } else {
      rmSync(dest, { recursive: true, force: true });
      renameSync(src, dest);
    }
  }
  rmdirSync(from);
}
/**
 * The moved pages still name their URL as /<default>/… in the router payload
 * ("c":["","bn","about",""]). Left alone, the client router would treat the
 * page as /bn/about/ (wrong links, a refetch of a URL that no longer exists).
 * Drop the locale from that canonical path, as server mode does for rewrites.
 */
const plain = `"c":["","${DEFAULT_LOCALE}",`;
const escaped = `\\"c\\":[\\"\\",\\"${DEFAULT_LOCALE}\\",`;

function fixCanonical(dir: string): number {
  let fixed = 0;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "_next" && !PREFIXED_LOCALES.includes(name)) fixed += fixCanonical(full);
      continue;
    }
    if (!/.(html|txt)$/.test(name)) continue;
    const before = readFileSync(full, "utf8");
    const after = before.replaceAll(plain, `"c":["",`).replaceAll(escaped, `\\"c\\":[\\"\\",`);
    if (after !== before) {
      writeFileSync(full, after);
      fixed += 1;
    }
  }
  return fixed;
}

const defaultDir = path.join(OUT, DEFAULT_LOCALE);
if (existsSync(defaultDir)) {
  moveInto(defaultDir, OUT);
  const home = path.join(OUT, "index.html");
  if (fixCanonical(OUT) === 0 || readFileSync(home, "utf8").includes(escaped)) {
    throw new Error(
      "postbuild: could not rewrite the router payload of the default locale. Next.js may have changed its format; see docs/adr/0004-i18n-routing.md.",
    );
  }
}
