import { describe, expect, it } from "vitest";
import { cardSheet, fileName, nextArrival, pageNames } from "./scan";

const file = (doc: string) => ({ doc, name: `${doc}.jpg`, type: "image/jpeg", size: 10, modified: 1 });
const SCAN = ["scan-20-000", "scan-20-001", "scan-20-pdf"].map(file);
const SHARED = ["share-10-000", "share-10-001", "share-30-000"].map(file);

describe("nextArrival", () => {
  it("asks about a scan first, with its pages and its PDF", () => {
    const next = nextArrival([...SHARED, ...SCAN], new Set());
    expect(next).toMatchObject({ kind: "scan", group: "scan-20", pages: SCAN.slice(0, 2), pdf: SCAN[2] });
  });
  it("asks about everything shared in one go", () => {
    expect(nextArrival(SHARED, new Set())).toEqual({ kind: "share", group: "share-10", all: SHARED });
  });
  it("leaves out what is in the queue, and the other parts of a scan that is", () => {
    expect(nextArrival(SCAN, new Set(["scan-20-pdf"]))).toBeNull();
    expect(nextArrival(SHARED, new Set(["share-10-000"]))?.all).toEqual(SHARED.slice(1));
    expect(nextArrival([], new Set())).toBeNull();
  });
});

describe("names", () => {
  it("keeps a typed name safe", () => {
    expect(fileName('  a/b\\c:*?"<>|  জমির   দলিল ')).toBe("a b c জমির দলিল");
    expect(fileName("../..")).toBe("..");
    expect(fileName(" ... ")).toBe("");
  });
  it("numbers pages only when there are several", () => {
    expect(pageNames("Bill", 1)).toEqual(["Bill.jpg"]);
    expect(pageNames("Bill", 2)).toEqual(["Bill (1).jpg", "Bill (2).jpg"]);
  });
});

describe("cardSheet", () => {
  const side = (width: number, height: number) =>
    new Blob([
      Uint8Array.from([
        ...[0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0, 0],
      ]),
    ]);
  const placed = async (...sides: Blob[]) => {
    const text = new TextDecoder("latin1").decode(await (await cardSheet(sides)).arrayBuffer());
    return [...text.matchAll(/q (\S+) 0 0 (\S+) (\S+) (\S+) cm/g)].map((m) => m.slice(1).map(Number));
  };
  it("shows both sides in the card's real size, the front above the back, in the middle of A4", async () => {
    const [front, back] = await placed(side(856, 540), side(856, 540));
    // 85.6 mm wide.
    expect(front?.[0]).toBeCloseTo(242.6, 0);
    expect(front?.[2]).toBeCloseTo((595.3 - 242.6) / 2, 0);
    expect(front?.[3]).toBeGreaterThan((back?.[3] ?? 0) + (back?.[1] ?? 0));
    expect((front?.[3] ?? 0) + (front?.[1] ?? 0) + (back?.[3] ?? 0)).toBeCloseTo(841.9, 0);
  });
  it("leaves an upright card upright", async () => {
    const [front] = await placed(side(540, 856), side(540, 856));
    expect(front?.[1]).toBeGreaterThan(front?.[0] ?? 0);
  });
});
