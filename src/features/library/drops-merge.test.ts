import { describe, expect, it } from "vitest";
import { newerDrops } from "./merge";
import type { DropEntry, DropGuestEntry } from "./types";

const guest = (id: string, extra: Partial<DropGuestEntry> = {}): DropGuestEntry => ({
  id,
  label: id,
  token: `t-${id}`,
  key: `k-${id}`,
  expiresAt: 10,
  quota: 1,
  hasPassword: false,
  createdAt: 1,
  ...extra,
});
const drop = (id: string, guests: DropGuestEntry[], extra: Partial<DropEntry> = {}): DropEntry => ({
  id,
  name: id,
  chatId: -1,
  ownerSecret: "s",
  ownerKey: "k",
  createdAt: 1,
  guests,
  ...extra,
});

describe("newerDrops", () => {
  it("takes folders and guests made on another device", () => {
    const here = [drop("a", [guest("g1")])];
    const there = [drop("a", [guest("g1"), guest("g2")]), drop("b", [])];
    const out = newerDrops(here, there);
    expect(out.map((d) => d.id)).toEqual(["a", "b"]);
    expect(out[0]?.guests.map((g) => g.id)).toEqual(["g1", "g2"]);
  });

  it("keeps revoked links and closed folders closed, both ways", () => {
    const here = [drop("a", [guest("g1", { revokedAt: 5 }), guest("g2")])];
    const there = [drop("a", [guest("g1"), guest("g2", { revokedAt: 7 })], { closedAt: 9 })];
    const [a] = newerDrops(here, there);
    expect(a?.guests.find((g) => g.id === "g1")?.revokedAt).toBe(5);
    expect(a?.guests.find((g) => g.id === "g2")?.revokedAt).toBe(7);
    expect(a?.closedAt).toBe(9);
    // Once merged, the other device's copy has nothing new.
    expect(newerDrops(a ? [a] : [], here)).toEqual([]);
    expect(newerDrops(a ? [a] : [], there)).toEqual([]);
  });
});
