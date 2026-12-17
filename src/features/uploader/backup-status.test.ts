// @vitest-environment node
import { describe, expect, it } from "vitest";
import { statusIssues } from "./components/backup-status";

const DAY = 24 * 60 * 60 * 1000;
const now = 10 * DAY;

describe("statusIssues", () => {
  it("is empty when everything is fine", () => {
    const sources = [{ label: "Photos", kind: "folder" as const, autoSync: true, lastScanAt: now - 60_000 }];
    expect(
      statusIssues({ sources, needsPermission: new Set(), failed: 0, holding: null, paused: false, now }),
    ).toEqual([]);
  });

  it("lists permission, failures, pauses and stale folders, most important first", () => {
    const sources = [
      { label: "Old", kind: "folder" as const, autoSync: true, lastScanAt: now - 3 * DAY },
      { label: "Locked", kind: "folder" as const, autoSync: true, lastScanAt: now - 3 * DAY },
      { label: "Phone", kind: "device" as const, autoSync: false, lastScanAt: now - 9 * DAY },
    ];
    const issues = statusIssues({
      sources,
      needsPermission: new Set(["Locked"]),
      failed: 2,
      holding: "wifi",
      paused: false,
      now,
    });
    expect(issues.map((i) => i.kind)).toEqual(["permission", "failed", "holding", "stale"]);
    expect(issues[3]).toMatchObject({ label: "Old" });
  });

  it("shows paused instead of waiting", () => {
    const issues = statusIssues({
      sources: [],
      needsPermission: new Set(),
      failed: 0,
      holding: "battery",
      paused: true,
      now,
    });
    expect(issues).toEqual([{ kind: "paused" }]);
  });
});
