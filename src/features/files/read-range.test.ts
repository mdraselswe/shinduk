// @vitest-environment node
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileEntry } from "@/features/library";
import { forgetBlocks, readRange } from "./file-io";

const MB = 1024 * 1024;
const asked: number[] = [];

vi.mock("@/infrastructure/telegram", () => ({
  telegram: () => ({
    downloadChunk: ({ offset, limit }: { offset: number; limit: number }) => {
      asked.push(offset / MB);
      return Promise.resolve(new Uint8Array(limit).fill(offset / MB));
    },
  }),
  TgAuthError: class TgAuthError extends Error {},
}));

const video = { id: "v", parts: [{ chatId: -1, messageId: 5, size: 40 * MB }] } as unknown as FileEntry;
const play = async (block: number) => {
  asked.length = 0;
  const bytes = await readRange(video, block * MB, (block + 1) * MB);
  expect([bytes.byteLength, bytes[0]]).toEqual([MB, block]);
  return [...asked];
};

describe("a video read block by block", () => {
  beforeEach(forgetBlocks);

  it("fetches further ahead the longer it plays, each block once", async () => {
    expect(await play(0)).toEqual([0, 1]);
    expect(await play(1)).toEqual([2, 3, 4]);
    expect(await play(2)).toEqual([5, 6, 7]);
    expect(await play(3)).toEqual([8, 9]);
  });

  it("starts small again after a jump, and never asks past the end", async () => {
    await play(0);
    await play(1);
    expect(await play(20)).toEqual([20, 21]);
    expect(await play(39)).toEqual([39]);
  });
});
