import { jpegInfo, jpegPdf } from "@/lib/jpeg-pdf";
import type { InboxFile } from "@/infrastructure/native";

/** What waits in the inbox, put together as it came: one scan, or what was shared. */
export type Arrival =
  | { kind: "scan"; group: string; pages: InboxFile[]; pdf: InboxFile | null; all: InboxFile[] }
  | { kind: "share"; group: string; all: InboxFile[] };

/**
 * The next thing to ask about: everything shared so far in one go, each scan
 * on its own. `taken`: files the upload queue has already. Pure.
 */
export function nextArrival(files: readonly InboxFile[], taken: ReadonlySet<string>): Arrival | null {
  const open = files.filter((f) => !taken.has(f.doc));
  // A scan is saved as its pages or as its PDF: once a part of it is in the queue, the rest isn't wanted.
  const groupOf = (f: InboxFile) => f.doc.slice(0, f.doc.lastIndexOf("-"));
  const busy = new Set([...taken].map((doc) => doc.slice(0, doc.lastIndexOf("-"))));
  const scan = open.find((f) => f.doc.startsWith("scan-") && !busy.has(groupOf(f)));
  if (scan) {
    const group = groupOf(scan);
    const all = open.filter((f) => groupOf(f) === group);
    return {
      kind: "scan",
      group,
      all,
      pages: all.filter((f) => !f.doc.endsWith("-pdf")),
      pdf: all.find((f) => f.doc.endsWith("-pdf")) ?? null,
    };
  }
  const shared = open.filter((f) => f.doc.startsWith("share-"));
  return shared[0] ? { kind: "share", group: groupOf(shared[0]), all: shared } : null;
}

/** A name a person typed, safe as a file's; "" when nothing is left of it. Pure. */
export function fileName(typed: string): string {
  return typed
    .replace(/[\p{Cc}/\\:*?"<>|]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 100)
    .trim();
}

/** What a scan's pages are called: the name itself, numbered when there are several. Pure. */
export function pageNames(name: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${name}${count > 1 ? ` (${String(i + 1)})` : ""}.jpg`);
}

/** Points in a millimetre. */
const MM = 72 / 25.4;
const A4 = { width: 210 * MM, height: 297 * MM };
/** An identity or bank card (ISO 7810, ID-1). */
const CARD = { long: 85.6 * MM, short: 53.98 * MM };
const GAP = 12 * MM;

/** Both sides of a card on one A4 page, in the card's real size, one below the other. */
export async function cardSheet(sides: readonly Blob[]): Promise<Blob> {
  const pictures = await Promise.all(
    sides.map(async (side) => {
      const jpeg = new Uint8Array(await side.arrayBuffer());
      const info = jpegInfo(jpeg);
      if (!info) throw new Error("not-a-jpeg");
      const upright = info.height > info.width;
      const box = upright
        ? { width: CARD.short, height: CARD.long }
        : { width: CARD.long, height: CARD.short };
      const scale = Math.min(box.width / info.width, box.height / info.height);
      return { jpeg, width: info.width * scale, height: info.height * scale };
    }),
  );
  const tall = pictures.reduce((sum, p) => sum + p.height, 0) + GAP * (pictures.length - 1);
  let top = (A4.height + tall) / 2;
  return jpegPdf(
    A4,
    pictures.map((p) => {
      top -= p.height;
      const placed = { ...p, x: (A4.width - p.width) / 2, y: top };
      top -= GAP;
      return placed;
    }),
  );
}
