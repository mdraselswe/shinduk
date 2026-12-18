// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEDIA_INFO_LIMIT_MS, readMediaInfo } from "./media-info";

vi.mock("./media-worker-client", () => ({ imageInfoOffThread: () => new Promise(() => undefined) }));
vi.mock("exifr", () => ({ parse: () => Promise.resolve(undefined) }));

describe("reading photo details", () => {
  afterEach(() => vi.useRealTimers());

  it("lets the file upload without them when the decoder never answers", async () => {
    vi.useFakeTimers();
    const info = readMediaInfo(new Blob(["x"]), "IMG_1.jpeg", "photo");
    await vi.advanceTimersByTimeAsync(MEDIA_INFO_LIMIT_MS + 10);
    await expect(info).resolves.toEqual({ takenAt: null });
  });
});
