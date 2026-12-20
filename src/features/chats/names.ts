import type { TgDocument } from "@/infrastructure/telegram";

/** Names for files copied from a chat. Pure. */

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
};

const stamp = (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");

/** Its own name, or one made from what it is and when it was sent (compressed photos have none). */
export function chatFileName(doc: Pick<TgDocument, "fileName" | "mime" | "date">): string {
  const own = doc.fileName?.replaceAll("/", "_").trim();
  if (own) return own;
  const kind =
    doc.mime.split("/")[0] === "image" ? "photo" : doc.mime.split("/")[0] === "video" ? "video" : "file";
  return `${kind}_${stamp(doc.date)}.${EXTENSIONS[doc.mime] ?? "bin"}`;
}

/** The folder a chat's files go to: its name, without characters that make folders. */
export function chatFolder(title: string): string {
  const clean = title
    .replace(/[/\\\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return clean || "Chat";
}

/** Stands for the chat message a copy came from, so it isn't copied twice. */
export const copyMark = (doc: Pick<TgDocument, "chatId" | "messageId">) =>
  `tg:${String(doc.chatId)}:${String(doc.messageId)}`;
