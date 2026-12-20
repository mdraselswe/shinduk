import { describe, expect, it } from "vitest";
import { planTakeout, readSidecar, sidecarFor } from "./takeout-plan";

describe("Google Takeout", () => {
  it("finds each photo's JSON file, also cut short and numbered", () => {
    const jsons = [
      "IMG_0001.jpg.supplemental-metadata.json",
      "IMG_0002.jpg.json",
      "PXL_20230612_101112345.NIGHT.jpg.supplemental-me.json",
      "IMG_0003.jpg.supplemental-metadata(1).json",
      "IMG_0004.jpg(1).json",
      "IMG_0005.jpg.supplemental-metadata.json",
    ];
    expect(sidecarFor("IMG_0001.jpg", jsons)).toBe("IMG_0001.jpg.supplemental-metadata.json");
    expect(sidecarFor("IMG_0002.jpg", jsons)).toBe("IMG_0002.jpg.json");
    expect(sidecarFor("PXL_20230612_101112345.NIGHT.jpg", jsons)).toBe(
      "PXL_20230612_101112345.NIGHT.jpg.supplemental-me.json",
    );
    expect(sidecarFor("IMG_0003(1).jpg", jsons)).toBe("IMG_0003.jpg.supplemental-metadata(1).json");
    expect(sidecarFor("IMG_0004(1).jpg", jsons)).toBe("IMG_0004.jpg(1).json");
    expect(sidecarFor("IMG_0005-edited.jpg", jsons)).toBe("IMG_0005.jpg.supplemental-metadata.json");
    expect(sidecarFor("IMG_0009.jpg", jsons)).toBeNull();
  });

  it("uploads a photo once and keeps its albums", () => {
    const root = "Takeout/Google Photos";
    const plan = planTakeout([
      { path: `${root}/Photos from 2019/a.jpg`, size: 10 },
      { path: `${root}/Photos from 2019/a.jpg.supplemental-metadata.json`, size: 1 },
      { path: `${root}/Photos from 2019/b.jpg`, size: 20 },
      { path: `${root}/Photos from 2019/c.jpg`, size: 30 },
      { path: `${root}/Trip/a.jpg`, size: 10 },
      { path: `${root}/Trip/a.jpg.supplemental-metadata.json`, size: 1 },
      { path: `${root}/Trip/metadata.json`, size: 1 },
      { path: `${root}/Trip/b.jpg`, size: 20 },
      // Someone else's photo in a shared album: only here.
      { path: `${root}/Shared/x.jpg`, size: 5 },
      { path: `${root}/Shared/metadata.json`, size: 1 },
    ]);
    expect(plan.skip.sort()).toEqual([`${root}/Trip/a.jpg`, `${root}/Trip/b.jpg`]);
    expect(plan.albums.Trip?.sort()).toEqual([
      `${root}/Photos from 2019/a.jpg`,
      `${root}/Photos from 2019/b.jpg`,
    ]);
    expect(plan.albums.Shared).toEqual([`${root}/Shared/x.jpg`]);
    expect(plan.albums["Photos from 2019"]).toBeUndefined();
    expect(plan.sidecars[`${root}/Photos from 2019/a.jpg`]).toBe(
      `${root}/Photos from 2019/a.jpg.supplemental-metadata.json`,
    );
  });

  it("reads Google's date and star", () => {
    expect(readSidecar('{"photoTakenTime":{"timestamp":"1546300800"},"favorited":true}')).toEqual({
      takenAt: 1_546_300_800_000,
      favorite: true,
    });
    expect(readSidecar('{"photoTakenTime":{"timestamp":"0"}}')).toEqual({ takenAt: null, favorite: false });
    expect(readSidecar("not json")).toBeNull();
  });
});
