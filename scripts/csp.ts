/**
 * Runs after postbuild in static mode: adds a Content-Security-Policy <meta>
 * to every exported HTML file, allowing exactly that page's inline scripts
 * (by SHA-256) and no others. See docs/adr/0007-browser-only-telegram-client.md.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

// Next loads .env files for `next build`; this script runs on its own, so load them first.
// loadEnvFile never overwrites a variable that is already set, so the file
// that should win (Next's order) is loaded first.
for (const file of [".env.production.local", ".env.local", ".env.production", ".env"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}
const { site } = await import("../src/config/index.ts");
const { publicEnv } = await import("../src/config/env.ts");
const { contentSecurityPolicy } = await import("../src/config/security.ts");

const OUT = path.resolve("out");
if (site.render !== "static" || !existsSync(OUT)) process.exit(0);

const relayOrigin = publicEnv.NEXT_PUBLIC_RELAY_URL ? new URL(publicEnv.NEXT_PUBLIC_RELAY_URL).origin : null;
const INLINE = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;

const htmlFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "_next" ? [] : htmlFiles(full);
    return name.endsWith(".html") ? [full] : [];
  });

let pages = 0;
for (const file of htmlFiles(OUT)) {
  const html = readFileSync(file, "utf8");
  if (html.includes('http-equiv="Content-Security-Policy"')) continue;
  const hashes = new Set<string>();
  for (const match of html.matchAll(INLINE)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (/type="application\/(ld\+)?json"/.test(attrs)) continue; // data, not script
    hashes.add(createHash("sha256").update(body, "utf8").digest("base64"));
  }
  const policy = contentSecurityPolicy({ scriptHashes: [...hashes], relayOrigin });
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}"/>`;
  // After <meta charset> (it must sit in the first 1024 bytes), before any script.
  const charset = /<meta charSet="utf-8"\s*\/?>/i;
  const next = charset.test(html)
    ? html.replace(charset, (tag) => `${tag}${meta}`)
    : html.replace(/<head([^>]*)>/, (head) => `${head}${meta}`);
  if (next === html) throw new Error(`csp: no <head> in ${path.relative(OUT, file)}`);
  writeFileSync(file, next);
  pages += 1;
}
process.stdout.write(
  `csp: policy added to ${String(pages)} pages${relayOrigin ? ` (relay ${relayOrigin})` : ""}\n`,
);
