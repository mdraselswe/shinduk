import { libraryDb, rowsWith } from "@/features/library";
import { countQueue, WAITING_STATES } from "@/features/uploader";

export interface QueueSummary {
  total: number;
  finished: number;
  pending: number;
  /** Of those pending: in a folder that needs the person's permission first. */
  blocked: number;
  failed: number;
}

export const NO_UPLOADS: QueueSummary = {
  total: 0,
  finished: 0,
  pending: 0,
  blocked: 0,
  failed: 0,
};

/**
 * The upload queue in five numbers, from the index alone. It runs every few
 * seconds of a backup, also in the tray: reading the rows of 30,000 waiting
 * files each time kept a fifth of a processor core busy for days.
 */
export async function summariseQueue(): Promise<QueueSummary> {
  const [{ waiting, finished, failed }, noAccess] = await Promise.all([
    countQueue(),
    libraryDb().queue.where("error").equals("permission").count(),
  ]);
  return {
    total: waiting + finished + failed,
    finished,
    pending: waiting,
    blocked: Math.min(noAccess, waiting),
    failed,
  };
}

/** Bytes still to send. Reads every waiting file, so ask for it seldom. */
export async function bytesLeft(): Promise<number> {
  const rows = await rowsWith(libraryDb().queue, "state", WAITING_STATES);
  return rows.reduce((sum, q) => sum + Math.max(0, q.size - q.uploaded), 0);
}
