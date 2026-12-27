import { describe, expect, it } from "vitest";
import { joinPieces, PIECE, piecesOf } from "./pieces";

describe("pieces of a file", () => {
  it("cover the range exactly, in order", () => {
    expect(piecesOf(10, PIECE * 2 + 5)).toEqual([
      { offset: 10, limit: PIECE },
      { offset: 10 + PIECE, limit: PIECE },
      { offset: 10 + PIECE * 2, limit: 5 },
    ]);
    expect(piecesOf(4096, 1000)).toEqual([{ offset: 4096, limit: 1000 }]);
  });

  it("join again, also when the file ends early", () => {
    expect([...joinPieces([new Uint8Array([1, 2]), new Uint8Array([3]), new Uint8Array(0)])]).toEqual([
      1, 2, 3,
    ]);
  });
});
