import { site } from "@/config";
import {
  ensureDeviceSource,
  monthFolder,
  queueInbox,
  uploadEngine,
  type PickResult,
} from "@/features/uploader";
import { dropInbox, inMemory, openInbox } from "@/infrastructure/native";
import { cardSheet, pageNames, type Arrival } from "./scan";

export type Place = "files" | "vault";

export interface KeepOptions {
  place: Place;
  /** What the source is called, if this is its first file. */
  label: string;
  /** The folder scans go in. */
  folder: string;
  /** A scan's name, without an ending. */
  name: string;
  /** A scan as one PDF, as pictures, or both sides of a card on one sheet. */
  format: "pdf" | "photos" | "card";
  /** What was read on each page. */
  texts: readonly string[];
}

/** Puts a scan or shared files in the upload queue; what isn't needed leaves the phone. */
export async function keepArrival(arrival: Arrival, options: KeepOptions): Promise<PickResult> {
  const source = await ensureDeviceSource(options.place === "vault" ? "vault" : "device", options.label);
  const result =
    arrival.kind === "scan"
      ? await keepScan(arrival, source.id, options)
      : await queueInbox(source.id, byMonth(arrival.all.map(openInbox), options.place));
  if (result.queued) uploadEngine.kick();
  return result;
}

async function keepScan(
  scan: Extract<Arrival, { kind: "scan" }>,
  sourceId: string,
  { place, folder, name, format, texts }: KeepOptions,
): Promise<PickResult> {
  const files = await scanFiles(scan, name, format);
  const text = (file: File) => {
    if (place === "vault" || !texts.length) return undefined;
    return files.length > 1 ? texts[files.indexOf(file)] : texts.join("\n\n");
  };
  const year = monthFolder(Date.now(), site.i18n.timeZone).slice(0, 4);
  const where = place === "vault" ? "" : `${folder}/${year}`;
  const result = await queueInbox(sourceId, [{ folder: where, files }], { text });
  // The pages when the PDF was wanted, and the other way round.
  const used = new Set(format === "card" ? [] : format === "pdf" && scan.pdf ? [scan.pdf] : scan.pages);
  await dropInbox(scan.all.filter((f) => !used.has(f)).map((f) => f.doc));
  return result;
}

async function scanFiles(
  scan: Extract<Arrival, { kind: "scan" }>,
  name: string,
  format: KeepOptions["format"],
): Promise<File[]> {
  if (format === "card") {
    const sheet = await cardSheet(await Promise.all(scan.pages.map((page) => inMemory(openInbox(page)))));
    return [new File([sheet], `${name}.pdf`, { type: sheet.type, lastModified: Date.now() })];
  }
  if (format === "pdf" && scan.pdf) return [openInbox({ ...scan.pdf, name: `${name}.pdf` })];
  const names = pageNames(name, scan.pages.length);
  return scan.pages.map((page, i) => openInbox({ ...page, name: names[i] ?? page.name }));
}

/** Shared files lie with the phone's other ones, by month; the vault has no folders. */
function byMonth(files: readonly File[], place: Place): { folder: string; files: File[] }[] {
  if (place === "vault") return [{ folder: "", files: [...files] }];
  const groups = new Map<string, File[]>();
  for (const file of files) {
    const month = monthFolder(file.lastModified || Date.now(), site.i18n.timeZone);
    groups.set(month, [...(groups.get(month) ?? []), file]);
  }
  return [...groups].map(([folder, list]) => ({ folder, files: list }));
}
