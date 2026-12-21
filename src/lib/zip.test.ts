// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openZipEntry, readZipEntries, safeZipPath, ZipError } from "./zip";
import { makeZip, type Input } from "./zip.fixture";

const text = (s: string) => new TextEncoder().encode(s);
const read = async (stream: ReadableStream<Uint8Array>) =>
  new TextDecoder().decode(await new Response(stream).arrayBuffer());

describe("zip", () => {
  const inputs: Input[] = [
    { path: "Takeout/Google Photos/Trip/a.jpg", data: text("stored photo bytes") },
    {
      path: "Takeout/Google Photos/Trip/a.jpg.json",
      data: text('{"title":"a.jpg"}'.repeat(50)),
      deflate: true,
    },
    { path: "Takeout/Google Photos/Trip/", data: new Uint8Array(0) },
  ];

  it.each([false, true])("lists and unpacks entries (zip64: %s)", async (zip64) => {
    const zip = await makeZip(inputs, zip64);
    const entries = await readZipEntries(zip);
    expect(entries.map((e) => [e.path, e.size, e.directory, e.supported])).toEqual([
      ["Takeout/Google Photos/Trip/a.jpg", 18, false, true],
      ["Takeout/Google Photos/Trip/a.jpg.json", 850, false, true],
      ["Takeout/Google Photos/Trip/", 0, true, true],
    ]);
    expect(new Date(entries[0]?.modifiedAt ?? 0).getFullYear()).toBe(2024);
    const [photo, json] = entries;
    if (!photo || !json) throw new Error("missing");
    expect(await read(await openZipEntry(zip, photo))).toBe("stored photo bytes");
    expect(await read(await openZipEntry(zip, json))).toBe('{"title":"a.jpg"}'.repeat(50));
  });

  it("says when a file is not a zip, or is cut short", async () => {
    await expect(readZipEntries(new Blob([text("hello")]))).rejects.toBeInstanceOf(ZipError);
    const zip = await makeZip(inputs);
    const cut = zip.slice(0, zip.size - 30);
    await expect(readZipEntries(cut)).rejects.toBeInstanceOf(ZipError);
  });

  it("keeps paths inside the folder", () => {
    expect(safeZipPath("Takeout/Google Photos/a.jpg")).toBe("Takeout/Google Photos/a.jpg");
    expect(safeZipPath("../../Windows/x.dll")).toBe("Windows/x.dll");
    expect(safeZipPath("/abs/./b.jpg")).toBe("abs/b.jpg");
    expect(safeZipPath("C:/Users/x.jpg")).toBe("Users/x.jpg");
    expect(safeZipPath("a/b:c?.jpg")).toBe("a/b_c_.jpg");
    expect(safeZipPath("../..")).toBeNull();
  });
});
