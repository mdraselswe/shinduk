import { libraryDb, rowsWith } from "@/features/library";
import { countQueue, WAITING_STATES } from "@/features/uploader";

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

/** The upload queue in five numbers. Only files still to send are read; finished ones are counted. */
export async function summariseQueue(): Promise<QueueSummary> {
  const { finished, failed } = await countQueue();
  const s = { ...NO_UPLOADS, finished, failed };
  for (const q of await rowsWith(libraryDb().queue, "state", WAITING_STATES)) {
    s.pending += 1;
    if (q.error === "permission") s.blocked += 1;
    s.bytesLeft += Math.max(0, q.size - q.uploaded);
  }
  return { ...s, total: s.pending + finished + failed };
}
