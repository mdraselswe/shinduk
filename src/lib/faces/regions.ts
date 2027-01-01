/**
 * Finding faces far away. The detector looks at a small copy of what it is
 * given, so in a group photo the faces at the back are lost. The picture is
 * looked at whole and then in four overlapping quarters, where each face is
 * about twice as big. Pure, for tests.
 */

/** Left, top, width and height. */
export type Box = [number, number, number, number];

/** Photos at least this long are also looked at in quarters. */
export const QUARTERS_FROM = 900;
const SHARE = 0.6;

/** The parts of a picture to look at, in pixels: the whole, then the quarters. */
export function regions(width: number, height: number): Box[] {
  const whole: Box = [0, 0, width, height];
  if (Math.max(width, height) < QUARTERS_FROM) return [whole];
  const w = Math.round(width * SHARE);
  const h = Math.round(height * SHARE);
  return [whole, [0, 0, w, h], [width - w, 0, w, h], [0, height - h, w, h], [width - w, height - h, w, h]];
}

/** A face cut by the edge of a quarter (not by the edge of the picture) is found whole in another. */
export function isCut(face: Box, region: Box, width: number, height: number, slack = 2): boolean {
  const [x, y, w, h] = face;
  const [rx, ry, rw, rh] = region;
  return (
    (x <= rx + slack && rx > 0) ||
    (y <= ry + slack && ry > 0) ||
    (x + w >= rx + rw - slack && rx + rw < width) ||
    (y + h >= ry + rh - slack && ry + rh < height)
  );
}

/** How much of the smaller box lies inside the other (0–1). */
export function overlap(a: Box, b: Box): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  const smaller = Math.min(a[2] * a[3], b[2] * b[3]);
  return w > 0 && h > 0 && smaller > 0 ? (w * h) / smaller : 0;
}

/** Each face once: of two boxes over the same face, the surer one stays. */
export function distinct<T extends { box: Box; score: number }>(faces: readonly T[], most = 0.5): T[] {
  const kept: T[] = [];
  for (const face of [...faces].sort((a, b) => b.score - a.score))
    if (kept.every((other) => overlap(face.box, other.box) < most)) kept.push(face);
  return kept;
}
