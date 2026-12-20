import { describe, expect, it } from "vitest";
import { withoutNested } from "./phone-storage";

describe("whole-phone backup", () => {
  it("reads a folder inside another ticked one only once", () => {
    const pictures = { doc: "/storage/emulated/0/Pictures" };
    const shots = { doc: "/storage/emulated/0/Pictures/Screenshots" };
    const camera = { doc: "/storage/emulated/0/DCIM/Camera" };
    const pics2 = { doc: "/storage/emulated/0/Pictures2" };
    expect(withoutNested([pictures, shots, camera, pics2])).toEqual([pictures, camera, pics2]);
  });
});
