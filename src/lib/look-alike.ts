/**
 * Photos that look alike: a 64-bit "difference hash" of a small grey copy
 * (each bit says whether a pixel is brighter than the one to its right), and
 * groups of photos whose hashes differ in only a few bits. A resized,
 * re-compressed or format-changed copy keeps almost the same hash; a crop or
 * a different shot does not. Pure, for tests.
 */

/** Width and height of the grey copy the hash is made from. */
export const LOOK_W = 9;
export const LOOK_H = 8;

/** Bits that may differ for two photos to count as the same picture. */
export const LOOK_ALIKE_BITS = 5;

/** The hash as 16 hex digits, from LOOK_W × LOOK_H grey values (row by row). */
export function differenceHash(grey: ArrayLike<number>): string {
  if (grey.length < LOOK_W * LOOK_H) throw new Error("too few pixels");
  let hex = "";
  let nibble = 0;
  let bits = 0;
  for (let y = 0; y < LOOK_H; y += 1) {
    for (let x = 0; x < LOOK_W - 1; x += 1) {
      const left = grey[y * LOOK_W + x] ?? 0;
      const right = grey[y * LOOK_W + x + 1] ?? 0;
      nibble = (nibble << 1) | (left > right ? 1 : 0);
      bits += 1;
      if (bits === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bits = 0;
      }
    }
  }
  return hex;
}

/** Grey values (0–255) from RGBA pixels. */
export function toGrey(rgba: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4)
    out.push(0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0));
  return out;
}

const POP = Array.from({ length: 16 }, (_, n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1));

/** How many bits two hashes differ in. */
export function hashDistance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d += POP[parseInt(a.charAt(i), 16) ^ parseInt(b.charAt(i), 16)] ?? 4;
  return d;
}

/** A plain picture (one colour, a gradient) hashes to almost all 0s or 1s, and would match every other one. */
function tooPlain(hash: string): boolean {
  let ones = 0;
  for (const ch of hash) ones += POP[parseInt(ch, 16)] ?? 0;
  return ones <= 3 || ones >= 61;
}

export interface Look {
  id: string;
  hash: string;
  /** Width / height, when known: a crop to another shape is not the same picture. */
  ratio?: number;
}

/**
 * Groups of two or more that look alike. Two hashes within LOOK_ALIKE_BITS
 * share at least one of six 2-digit bands exactly (pigeonhole), so only those
 * are compared.
 */
export function lookAlikeGroups(looks: readonly Look[], bits = LOOK_ALIKE_BITS): string[][] {
  const usable = looks.filter((l) => l.hash.length === 16 && !tooPlain(l.hash));
  const parent = usable.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    let n = i;
    while (parent[n] !== r) {
      const next = parent[n] ?? r;
      parent[n] = r;
      n = next;
    }
    return r;
  };
  const sameShape = (a: Look, b: Look) =>
    a.ratio === undefined ||
    b.ratio === undefined ||
    Math.abs(a.ratio - b.ratio) <= 0.04 * Math.max(a.ratio, b.ratio);
  const compared = new Set<number>();
  // Six bands: 2+2+2+3+3+4 hex digits cover the 16. With up to 5 differing bits, one band is untouched.
  const BANDS: [number, number][] = [
    [0, 2],
    [2, 4],
    [4, 6],
    [6, 9],
    [9, 12],
    [12, 16],
  ];
  for (const [from, to] of BANDS) {
    const buckets = new Map<string, number[]>();
    for (const [i, look] of usable.entries()) {
      const key = look.hash.slice(from, to);
      const list = buckets.get(key);
      if (list) list.push(i);
      else buckets.set(key, [i]);
    }
    for (const list of buckets.values()) {
      if (list.length < 2 || list.length > 400) continue;
      for (let x = 0; x < list.length; x += 1) {
        for (let y = x + 1; y < list.length; y += 1) {
          const a = list[x] ?? 0;
          const b = list[y] ?? 0;
          const pair = a * usable.length + b;
          if (compared.has(pair)) continue;
          compared.add(pair);
          const la = usable[a];
          const lb = usable[b];
          if (!la || !lb || !sameShape(la, lb)) continue;
          if (hashDistance(la.hash, lb.hash) <= bits) parent[root(a)] = root(b);
        }
      }
    }
  }
  const groups = new Map<number, string[]>();
  for (const [i, look] of usable.entries()) {
    const r = root(i);
    const list = groups.get(r);
    if (list) list.push(look.id);
    else groups.set(r, [look.id]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}
