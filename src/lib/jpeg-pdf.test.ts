import { describe, expect, it } from "vitest";
import { jpegInfo, jpegPdf } from "./jpeg-pdf";

/** A JPEG's header only: start, one table to skip, then the frame with its size. */
const jpeg = (width: number, height: number, channels = 3) =>
  Uint8Array.from([
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2],
    ...[0xff, 0xc4, 0, 3, 9],
    ...[0xff, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, channels, 0, 0],
    ...[0xff, 0xd9],
  ]);

describe("jpegInfo", () => {
  it("reads the size past other segments and filler", () => {
    expect(jpegInfo(jpeg(1000, 630))).toEqual({ width: 1000, height: 630, channels: 3 });
  });
  it("says no to anything else", () => {
    expect(jpegInfo(new TextEncoder().encode("%PDF-1.4 and so on"))).toBeNull();
    expect(jpegInfo(new Uint8Array(0))).toBeNull();
    expect(jpegInfo(jpeg(10, 10).slice(0, 12))).toBeNull();
  });
});

describe("jpegPdf", () => {
  it("puts the pictures in unchanged, with a table that points at every object", async () => {
    const picture = jpeg(1000, 630);
    const placed = { jpeg: picture, x: 10, y: 20.5, width: 100, height: 63 };
    const pdf = jpegPdf({ width: 595, height: 842 }, [placed, { ...placed, jpeg: jpeg(5, 5, 1), y: 200 }]);
    expect(pdf.type).toBe("application/pdf");
    // One letter for each byte, so places in the text are places in the file.
    const text = new TextDecoder("latin1").decode(await pdf.arrayBuffer());
    expect(text).toContain("q 100 0 0 63 10 20.5 cm /P0 Do Q");
    expect(text).toContain(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0));
    expect(text).toContain("/DeviceGray");
    const table = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(table, table + 4)).toBe("xref");
    const starts = [...text.slice(table).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    expect(starts).toHaveLength(6);
    starts.forEach((at, i) => expect(text.slice(at, at + 7)).toBe(`${String(i + 1)} 0 obj`));
  });
  it("refuses what it can't show", () => {
    const one = { x: 0, y: 0, width: 1, height: 1 };
    expect(() => jpegPdf({ width: 1, height: 1 }, [{ ...one, jpeg: new Uint8Array(20) }])).toThrow();
    expect(() => jpegPdf({ width: 1, height: 1 }, [{ ...one, jpeg: jpeg(5, 5, 4) }])).toThrow();
  });
});
