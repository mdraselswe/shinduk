/**
 * Comparing face descriptors. The same measure as the Human library's
 * `match.similarity` (Euclidean distance, multiplier 25, normalised to 0.2–0.8),
 * so its guidance holds: higher is more alike. Pure, for tests.
 */

/** Joining a person needs at least this much likeness to their average face. */
export const SAME_PERSON = 0.72;
/** "Is this the same person?" suggestions start here. */
export const MAYBE_SAME = 0.62;

export function similarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  const dist = Math.round(100 * 25 * sum) / 100;
  if (dist === 0) return 1;
  const norm = (1 - Math.sqrt(dist) / 100 - 0.2) / 0.6;
  return Math.round(100 * Math.max(0, Math.min(1, norm))) / 100;
}

/** Faces at least this wide (a share of the photo) describe a person well. */
export const CLEAR_WIDTH = 0.12;
/** Small faces (people far away in a group photo) look alike: they need much more likeness. */
export const SAME_PERSON_SMALL = 0.82;

/** How alike a face must be to join someone, by how big it is in the photo. */
export const thresholdFor = (width: number) => (width >= CLEAR_WIDTH ? SAME_PERSON : SAME_PERSON_SMALL);

/** The person whose average face is most like this one, if alike enough (skipping `taken`). */
export function closest<T extends { id?: string; centroid: ArrayLike<number> }>(
  embedding: ArrayLike<number>,
  people: readonly T[],
  threshold = SAME_PERSON,
  taken: ReadonlySet<string> = new Set(),
): { person: T; score: number } | null {
  let best: { person: T; score: number } | null = null;
  for (const person of people) {
    if (person.id !== undefined && taken.has(person.id)) continue;
    const score = similarity(embedding, person.centroid);
    if (score >= threshold && (!best || score > best.score)) best = { person, score };
  }
  return best;
}

/** The average of `count` faces with one more face added. */
export function addToMean(
  mean: ArrayLike<number>,
  count: number,
  next: ArrayLike<number>,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(next.length);
  for (let i = 0; i < next.length; i += 1) out[i] = ((mean[i] ?? 0) * count + (next[i] ?? 0)) / (count + 1);
  return out;
}

/** The average of two people's faces, weighted by how many each has (for a merge). */
export function mergeMeans(
  a: ArrayLike<number>,
  aCount: number,
  b: ArrayLike<number>,
  bCount: number,
): Float32Array<ArrayBuffer> {
  const total = Math.max(1, aCount + bCount);
  const out = new Float32Array(Math.max(a.length, b.length));
  for (let i = 0; i < out.length; i += 1) out[i] = ((a[i] ?? 0) * aCount + (b[i] ?? 0) * bCount) / total;
  return out;
}
