// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FileEntry } from "@/features/library";
import { storageReport } from "./storage";

const file = (id: string, kind: FileEntry["kind"], size: number, extra: Partial<FileEntry> = {}) =>
  ({ id, kind, size, ...extra }) as FileEntry;

describe("storageReport", () => {
  it("adds up kinds, trash and vault, and lists the largest files", () => {
    const r = storageReport(
      [
        file("a", "photo", 10),
        file("b", "video", 500),
        file("c", "photo", 30),
        file("d", "document", 5, { trashedAt: 1 }),
        file("e", "photo", 999, { vault: true }),
      ],
      2,
    );
    expect(r.files).toBe(4);
    expect(r.bytes).toBe(10 + 500 + 30 + 999);
    expect(r.byKind).toEqual([
      { kind: "video", files: 1, bytes: 500 },
      { kind: "photo", files: 2, bytes: 40 },
    ]);
    expect(r.largest.map((f) => f.id)).toEqual(["b", "c"]);
    expect(r.trash).toEqual({ files: 1, bytes: 5 });
    expect(r.vault).toEqual({ files: 1, bytes: 999 });
  });
});
