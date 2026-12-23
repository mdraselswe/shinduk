import type { UploadResume } from "@/features/library";
import { telegram } from "@/infrastructure/telegram";

/** Removes the finished pieces of a file that will not be finished: no file points to these messages. */
export function dropPieces(resume: UploadResume | undefined): void {
  const [first] = resume?.parts ?? [];
  if (!resume || !first) return;
  telegram()
    .deleteMessages(
      first.chatId,
      resume.parts.map((p) => p.messageId),
    )
    .catch((error: unknown) => console.warn("Unfinished pieces were not removed:", error));
}
