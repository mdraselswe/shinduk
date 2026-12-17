import { FILE_KINDS, type FileEntry, type FileKind } from "@/features/library";

export interface StorageReport {
  files: number;
  bytes: number;
  /** Every kind, biggest first; empty kinds left out. */
  byKind: { kind: FileKind; files: number; bytes: number }[];
  largest: FileEntry[];
  trash: { files: number; bytes: number };
  vault: { files: number; bytes: number };
}

/** What the library holds in Telegram, by kind, with the biggest files. Pure, for tests. */
export function storageReport(entries: readonly FileEntry[], top = 8): StorageReport {
  const kinds = new Map<FileKind, { files: number; bytes: number }>(
    FILE_KINDS.map((k) => [k, { files: 0, bytes: 0 }]),
  );
  const report: StorageReport = {
    files: 0,
    bytes: 0,
    byKind: [],
    largest: [],
    trash: { files: 0, bytes: 0 },
    vault: { files: 0, bytes: 0 },
  };
  const live: FileEntry[] = [];
  for (const f of entries) {
    if (f.trashedAt) {
      report.trash.files += 1;
      report.trash.bytes += f.size;
      continue;
    }
    report.files += 1;
    report.bytes += f.size;
    if (f.vault) {
      report.vault.files += 1;
      report.vault.bytes += f.size;
      continue;
    }
    const k = kinds.get(f.kind);
    if (k) {
      k.files += 1;
      k.bytes += f.size;
    }
    live.push(f);
  }
  report.byKind = [...kinds.entries()]
    .filter(([, v]) => v.files > 0)
    .map(([kind, v]) => ({ kind, ...v }))
    .sort((a, b) => b.bytes - a.bytes);
  report.largest = live.sort((a, b) => b.size - a.size).slice(0, top);
  return report;
}
