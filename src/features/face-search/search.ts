import { MAYBE_SAME, SAME_PERSON, similarity } from "@/lib/faces/match";
import type { FaceIndex } from "./face-index";

/** The files a face is in: the surer ones and the possible ones, the most alike first. */
export interface FaceMatches {
  sure: string[];
  maybe: string[];
}

export function searchIndex(index: FaceIndex, face: ArrayLike<number>): FaceMatches {
  const scored: { id: string; score: number }[] = [];
  for (const [id, faces] of index) {
    let score = 0;
    for (const other of faces) score = Math.max(score, similarity(face, other));
    if (score >= MAYBE_SAME) scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return {
    sure: scored.filter((s) => s.score >= SAME_PERSON).map((s) => s.id),
    maybe: scored.filter((s) => s.score < SAME_PERSON).map((s) => s.id),
  };
}
