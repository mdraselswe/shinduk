import { libraryDb, type UploadResume } from "@/features/library";
import { telegram } from "@/infrastructure/telegram";

/**
 * Removes the finished pieces of a file that will not be finished. A message
 * that a file in the library uses stays: the upload may have ended at that very moment.
 */
export function dropPieces(resume: Pick<UploadResume, "parts"> | undefined): void {
  if (!resume?.parts.length) return;
  removePieces(resume.parts).catch((error: unknown) =>
    console.warn("Unfinished pieces were not removed:", error),
  );
}

async function removePieces(parts: UploadResume["parts"]): Promise<void> {
  const [first] = parts;
  if (!first) return;
  const left = new Set(parts.map((p) => p.messageId));
  await libraryDb().files.each((f) => {
    for (const p of f.parts) if (p.chatId === first.chatId) left.delete(p.messageId);
  });
  if (left.size) await telegram().deleteMessages(first.chatId, [...left]);
}
