import { describe, expect, it } from "vitest";
import type { FileEntry } from "@/features/library";
import { oneOfEach, withCopies } from "./same-content";

const file = (id: string, patch: Partial<FileEntry> = {}): FileEntry => ({
  id,
  sourceId: "pc",
  path: `${id}.jpg`,
  name: `${id}.jpg`,
  size: 1,
  mime: "image/jpeg",
  kind: "photo",
  modifiedAt: 1,
  takenAt: null,
  date: 1,
  hash: `h-${id}`,
  quick: `q-${id}`,
  parts: [{ chatId: 1, messageId: id.charCodeAt(0), size: 1 }],
  vault: false,
  uploadedAt: 10,
  trashedAt: null,
  favorite: false,
  ...patch,
});

describe("one of each content", () => {
  it("shows a photo from a phone and a PC once, keeping the order", () => {
    const pc = file("pc", { hash: "same", uploadedAt: 5 });
    const phone = file("phone", { hash: "same", sourceId: "phone", uploadedAt: 7 });
    const other = file("other");
    const { items, copies } = oneOfEach([phone, other, pc]);
    expect(items.map((f) => f.id)).toEqual(["pc", "other"]);
    expect(copies.get("pc")?.map((f) => f.id)).toEqual(["pc", "phone"]);
    expect(copies.has("other")).toBe(false);
  });

  it("lets a starred copy stand for the rest", () => {
    const { items } = oneOfEach([
      file("a", { hash: "x" }),
      file("b", { hash: "x", favorite: true, uploadedAt: 99 }),
    ]);
    expect(items.map((f) => f.id)).toEqual(["b"]);
  });

  it("matches files without a hash by their Telegram message", () => {
    const parts = [{ chatId: 1, messageId: 42, size: 1 }];
    const { items } = oneOfEach([file("a", { hash: null, parts }), file("b", { hash: null, parts })]);
    expect(items).toHaveLength(1);
  });

  it("acts on every copy", () => {
    const { items, copies } = oneOfEach([file("a", { hash: "x" }), file("b", { hash: "x" }), file("c")]);
    expect(withCopies(items, copies).map((f) => f.id)).toEqual(["a", "b", "c"]);
  });
});
