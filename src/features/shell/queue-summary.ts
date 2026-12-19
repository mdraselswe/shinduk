import { libraryDb } from "@/features/library";

export interface QueueSummary {
  total: number;
  finished: number;
  pending: number;
  /** Of those pending: in a folder that needs the person's permission first. */
  blocked: number;
  failed: number;
  bytesLeft: number;
}

export const NO_UPLOADS: QueueSummary = {
  total: 0,
  finished: 0,
  pending: 0,
  blocked: 0,
  failed: 0,
  bytesLeft: 0,
};

/** The upload queue in five numbers. */
export async function summariseQueue(): Promise<QueueSummary> {
  const s = { ...NO_UPLOADS };
  await libraryDb().queue.each((q) => {
    s.total += 1;
    if (q.state === "done" || q.state === "skipped") s.finished += 1;
    else if (q.state === "failed") s.failed += 1;
    else {
      s.pending += 1;
      if (q.error === "permission") s.blocked += 1;
      s.bytesLeft += Math.max(0, q.size - q.uploaded);
    }
  });
  return s;
}
