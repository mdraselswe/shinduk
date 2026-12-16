// @vitest-environment node
import { describe, expect, it } from "vitest";
import { effectiveDate, groupByMonth, isPlausibleDate, mp4CreationTime, parseExifDate } from "./dates";

function box(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.byteLength);
  new DataView(out.buffer).setUint32(0, out.byteLength);
  out.set(
    [...type].map((c) => c.charCodeAt(0)),
    4,
  );
  out.set(body, 8);
  return out;
}

function mvhd(unixSeconds: number): Uint8Array {
  const body = new Uint8Array(100);
  new DataView(body.buffer).setUint32(4, unixSeconds + 2_082_844_800);
  return box("mvhd", body);
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
};

describe("dates", () => {
  it("reads the MP4 creation time from moov/mvhd", () => {
    const when = Date.UTC(2023, 5, 1, 10, 0, 0) / 1000;
    const file = concat(box("ftyp", new Uint8Array(16)), box("moov", mvhd(when)));
    expect(mp4CreationTime(file)).toBe(when * 1000);
  });

  it("finds moov in a tail slice that starts mid-box", () => {
    const when = Date.UTC(2021, 0, 2) / 1000;
    const tail = concat(new Uint8Array([1, 2, 3, 4, 5]), box("moov", mvhd(when)));
    expect(mp4CreationTime(tail)).toBe(when * 1000);
  });

  it("returns null when there is no movie header", () => {
    expect(mp4CreationTime(box("ftyp", new Uint8Array(16)))).toBeNull();
  });

  it("parses EXIF dates in a time zone", () => {
    expect(parseExifDate("2024:03:12 18:04:55", 360)).toBe(Date.UTC(2024, 2, 12, 12, 4, 55));
    expect(parseExifDate("garbage")).toBeNull();
  });

  it("prefers a plausible capture date", () => {
    expect(effectiveDate({ takenAt: Date.UTC(2020, 0, 1), modifiedAt: 5 })).toBe(Date.UTC(2020, 0, 1));
    expect(effectiveDate({ takenAt: 1000, modifiedAt: Date.UTC(2022, 0, 1) })).toBe(Date.UTC(2022, 0, 1));
    expect(isPlausibleDate(Date.UTC(1980, 0, 1))).toBe(false);
  });

  it("groups by month in Dhaka time", () => {
    // 2024-01-31 20:00 UTC is already 1 February in Dhaka (UTC+6).
    const items = [
      { id: "a", modifiedAt: Date.UTC(2024, 0, 31, 20) },
      { id: "b", modifiedAt: Date.UTC(2024, 0, 10) },
      { id: "c", modifiedAt: Date.UTC(2024, 1, 15) },
    ];
    const groups = groupByMonth(items, "Asia/Dhaka");
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
      ["2024-02", ["c", "a"]],
      ["2024-01", ["b"]],
    ]);
  });
});
