import { describe, expect, it } from "vitest";
import { sourceLabel } from "./source-label";

const t = (key: string) => (key === "upload.source.phone" ? "This phone" : "Vault");

describe("sourceLabel", () => {
  it("shows a phone made in Bangla in today's language", () => {
    expect(sourceLabel({ kind: "device", label: "এই ফোন" }, t)).toBe("This phone");
    expect(sourceLabel({ kind: "vault", label: "ভল্ট" }, t)).toBe("Vault");
  });

  it("keeps names the person gave, and folder names", () => {
    expect(sourceLabel({ kind: "device", label: "Rina's iPhone" }, t)).toBe("Rina's iPhone");
    expect(sourceLabel({ kind: "folder", label: "এই ফোন" }, t)).toBe("এই ফোন");
  });
});
