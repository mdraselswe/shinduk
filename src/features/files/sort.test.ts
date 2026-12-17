import { describe, expect, it } from "vitest";
import type { FileEntry } from "@/features/library";
import { nextSort, sortFiles } from "./sort";

const file = (name: string, date: number, size: number) => ({ name, date, size }) as FileEntry;
const files = [file("IMG_10.jpg", 3, 50), file("img_2.jpg", 1, 900), file("notes.txt", 2, 10)];
const names = (sorted: FileEntry[]) => sorted.map((f) => f.name);

describe("sorting files", () => {
  it("sorts names as people read them: any case, 2 before 10", () => {
    expect(names(sortFiles(files, { key: "name", reverse: false }))).toEqual([
      "img_2.jpg",
      "IMG_10.jpg",
      "notes.txt",
    ]);
  });

  it("starts with the newest and the biggest", () => {
    expect(names(sortFiles(files, { key: "date", reverse: false }))[0]).toBe("IMG_10.jpg");
    expect(names(sortFiles(files, { key: "size", reverse: false }))[0]).toBe("img_2.jpg");
    expect(names(sortFiles(files, { key: "size", reverse: true }))[0]).toBe("notes.txt");
  });

  it("leaves the list it was given alone", () => {
    sortFiles(files, { key: "size", reverse: false });
    expect(files[0]?.name).toBe("IMG_10.jpg");
  });

  it("turns around on a second press, starts over on another column", () => {
    const byName = { key: "name", reverse: false } as const;
    expect(nextSort(byName, "name")).toEqual({ key: "name", reverse: true });
    expect(nextSort({ key: "name", reverse: true }, "date")).toEqual({ key: "date", reverse: false });
  });
});
