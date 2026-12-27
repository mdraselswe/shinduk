/** One question to Telegram: small enough that several travel side by side over the download connections. */
export const PIECE = 256 * 1024;

/** The byte range in pieces of at most PIECE, in order. */
export function piecesOf(offset: number, limit: number): { offset: number; limit: number }[] {
  const out: { offset: number; limit: number }[] = [];
  for (let at = offset; at < offset + limit; at += PIECE)
    out.push({ offset: at, limit: Math.min(PIECE, offset + limit - at) });
  return out;
}

/** The pieces as one; those after the end of the file are empty. */
export function joinPieces(pieces: readonly Uint8Array[]): Uint8Array {
  const [only] = pieces;
  if (only && pieces.length === 1) return only;
  const whole = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}
