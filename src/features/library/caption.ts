import { fromBase64Url, toBase64Url } from "@/lib/crypto";

/**
 * Every file Shinduk uploads carries a caption: two readable lines for anyone
 * opening the group in Telegram, plus one machine line ("sk1:…") so the index
 * can be rebuilt from Telegram alone if the index backup is ever lost.
 * Telegram captions are limited to 1024 characters (free accounts).
 */

export const CAPTION_LIMIT = 1024;
const PREFIX = "sk1:";

export interface CaptionMeta {
  /** library file id */
  id: string;
  /** backup source id */
  src: string;
  /** relative path inside the source */
  p: string;
  /** size in bytes of the whole file */
  s: number;
  /** last-modified time (ms) */
  m: number;
  /** capture time (ms), if known */
  t?: number;
  /** SHA-256 (base64url) of the whole file */
  h?: string;
  /** part index and count for split files */
  pi?: number;
  pc?: number;
  /** encrypted (vault) — the path is then a random name */
  e?: 1;
}

function encodeMeta(meta: CaptionMeta): string {
  return PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(meta)));
}

export function formatBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit] ?? "B"}`;
}

/** Builds a caption that always fits Telegram's limit (long paths are shortened, never the meta line). */
export function buildCaption(meta: CaptionMeta, displayDate: string): string {
  let m = { ...meta };
  let line = encodeMeta(m);
  // Shorten the path inside the meta until it fits; the index keeps the full path.
  while (line.length > CAPTION_LIMIT - 120 && m.p.length > 16) {
    m = { ...m, p: `…${m.p.slice(Math.ceil(m.p.length / 4))}` };
    line = encodeMeta(m);
  }
  const part = meta.pc && meta.pc > 1 ? ` · part ${String((meta.pi ?? 0) + 1)}/${String(meta.pc)}` : "";
  const name = meta.e ? "🔐 Vault file" : `📄 ${meta.p}`;
  const head = `${name}\n🗓 ${displayDate} · ${formatBytes(meta.s)}${part}\n#shinduk\n`;
  const room = CAPTION_LIMIT - line.length - 1;
  const top = head.length > room ? `${head.slice(0, Math.max(0, room - 2))}…\n` : head;
  return top + line;
}

export function parseCaption(caption: string | null | undefined): CaptionMeta | null {
  if (!caption) return null;
  const line = caption.split("\n").find((l) => l.startsWith(PREFIX));
  if (!line) return null;
  try {
    const meta = JSON.parse(new TextDecoder().decode(fromBase64Url(line.slice(PREFIX.length)))) as unknown;
    if (
      typeof meta === "object" &&
      meta !== null &&
      "id" in meta &&
      "p" in meta &&
      "s" in meta &&
      typeof meta.id === "string" &&
      typeof meta.p === "string" &&
      typeof meta.s === "number"
    ) {
      return meta as CaptionMeta;
    }
  } catch {
    // Not ours, or damaged: ignore.
  }
  return null;
}
