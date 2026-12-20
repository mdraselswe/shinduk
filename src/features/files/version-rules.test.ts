import { describe, expect, it } from "vitest";
import { KEEP_VERSIONS_FOR, versionsToDrop } from "./version-rules";

const DAY = 86_400_000;
const now = 1_800_000_000_000;

/** v1 ← v2 ← … ← vN ← "current": v1 is the oldest. */
function chain(length: number, everyDays = 1) {
  return Array.from({ length }, (_, i) => ({
    id: `v${String(i + 1)}`,
    replacedBy: i + 1 === length ? "current" : `v${String(i + 2)}`,
    trashedAt: now - (length - i) * everyDays * DAY,
  }));
}

describe("earlier versions", () => {
  it("keeps ten for each file", () => {
    expect(versionsToDrop(chain(10), now)).toEqual([]);
    expect(versionsToDrop(chain(13), now)).toEqual(["v1", "v2", "v3"]);
  });

  it("keeps them for a year", () => {
    const old = chain(3, 200);
    expect(versionsToDrop(old, now)).toEqual(["v1", "v2"]);
    expect(
      versionsToDrop([{ id: "a", replacedBy: "b", trashedAt: now - KEEP_VERSIONS_FOR + DAY }], now),
    ).toEqual([]);
  });

  it("counts each file on its own and survives a loop", () => {
    const two = [
      ...chain(6),
      ...chain(6).map((v) => ({ ...v, id: `w${v.id}`, replacedBy: `w${v.replacedBy}` })),
    ];
    expect(versionsToDrop(two, now)).toEqual([]);
    expect(
      versionsToDrop(
        [
          { id: "a", replacedBy: "b", trashedAt: now },
          { id: "b", replacedBy: "a", trashedAt: now },
        ],
        now,
      ),
    ).toEqual([]);
  });
});
