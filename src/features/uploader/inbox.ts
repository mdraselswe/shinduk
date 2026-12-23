/** Files the service worker received from the phone's share sheet (see scripts/sw.template.js). */
const INBOX = "shinduk-share-inbox";

export async function takeSharedFiles(): Promise<File[]> {
  if (typeof caches === "undefined") return [];
  const cache = await caches.open(INBOX);
  const files: File[] = [];
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    if (!response) continue;
    const blob = await response.blob();
    const name = decodeURIComponent(response.headers.get("X-File-Name") ?? "shared-file");
    const lastModified = Number(response.headers.get("X-Last-Modified")) || Date.now();
    files.push(new File([blob], name, { type: blob.type, lastModified }));
    await cache.delete(request);
  }
  return files;
}

type DropItem = Pick<DataTransferItem, "kind" | "webkitGetAsEntry"> & {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
};

export interface Dropped {
  /** Folders the browser can keep watching (Chrome, Edge). */
  folders: FileSystemDirectoryHandle[];
  /** Everything else, with its folder path. */
  loose: { file: File; path: string }[];
}

/**
 * What was dropped. The browser empties the list as soon as the drop event is
 * over, so every item is asked for before the first wait.
 */
export async function readDrop(items: Iterable<DropItem>): Promise<Dropped> {
  const asked = [...items]
    .filter((i) => i.kind === "file")
    .map((i) => ({
      entry: i.webkitGetAsEntry(),
      handle: i.getAsFileSystemHandle?.().catch(() => null) ?? null,
    }));
  const folders: FileSystemDirectoryHandle[] = [];
  const entries: FileSystemEntry[] = [];
  for (const { entry, handle } of asked) {
    const got = await handle;
    if (got?.kind === "directory") folders.push(got as FileSystemDirectoryHandle);
    else if (entry) entries.push(entry);
  }
  return { folders, loose: await filesIn(entries) };
}

async function filesIn(entries: readonly FileSystemEntry[]): Promise<{ file: File; path: string }[]> {
  const out: { file: File; path: string }[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      out.push({ file, path: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    }
  };
  for (const entry of entries) await walk(entry, "");
  return out;
}

/** Folder for phone picks: by month, so the phone source reads like a gallery. */
export function monthFolder(lastModified: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(lastModified);
  const year = parts.find((p) => p.type === "year")?.value ?? "0000";
  const month = parts.find((p) => p.type === "month")?.value ?? "00";
  return `${year}/${month}`;
}
