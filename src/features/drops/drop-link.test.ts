// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  cleanPath,
  dropKey,
  guestFragment,
  guestUrl,
  joinPath,
  newId,
  newKey,
  newSecret,
  openMeta,
  parseGuestFragment,
  parseViewFragment,
  viewUrl,
} from "./drop-link";
import { encryptJson, fromBase64Url } from "@/lib/crypto";

describe("guest links", () => {
  it("round-trips a link through its fragment", () => {
    const link = { dropId: newId(), guestId: newId(), token: newSecret(), key: fromBase64Url(newKey()) };
    const url = guestUrl("https://shinduk.example/", link);
    expect(url.startsWith("https://shinduk.example/g/#")).toBe(true);
    const back = parseGuestFragment(new URL(url).hash);
    expect(back).toEqual(link);
    expect(guestFragment(link).split(".")).toHaveLength(4);
  });

  it("refuses broken or cut fragments", () => {
    expect(parseGuestFragment("")).toBeNull();
    expect(parseGuestFragment("#abc.def")).toBeNull();
    const ok = guestFragment({
      dropId: newId(),
      guestId: newId(),
      token: newSecret(),
      key: fromBase64Url(newKey()),
    });
    expect(parseGuestFragment(ok.slice(0, -2))).toBeNull();
  });
});

describe("folder paths", () => {
  it("drops stray slashes, so a file sent inside a folder shows there", () => {
    expect(joinPath("Trip", "")).toBe("Trip");
    expect(joinPath("", "")).toBe("");
    expect(joinPath("Trip", "Day 1/")).toBe("Trip/Day 1");
    expect(cleanPath("/Trip//Day 1/")).toBe("Trip/Day 1");
  });

  it("repairs a path kept with a trailing slash by an earlier version", async () => {
    const key = await dropKey(newKey());
    const meta = await encryptJson({ n: "a.jpg", p: "Trip/", t: "image/jpeg", s: 1, m: 1 }, key);
    expect((await openMeta(meta, key)).p).toBe("Trip");
  });
});

describe("public view links", () => {
  it("round-trips, and is never read as an upload link", () => {
    const link = { dropId: newId(), viewId: newId(), token: newSecret(), key: fromBase64Url(newKey()) };
    const hash = new URL(viewUrl("https://shinduk.example", link)).hash;
    expect(parseViewFragment(hash)).toEqual(link);
    expect(parseGuestFragment(hash)).toBeNull();
    expect(parseViewFragment(hash.replace("#v.", "#"))).toBeNull();
  });
});
