import { describe, expect, it } from "vitest";
import { guestFragment, guestUrl, newId, newKey, newSecret, parseGuestFragment } from "./drop-link";
import { fromBase64Url } from "@/lib/crypto";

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
