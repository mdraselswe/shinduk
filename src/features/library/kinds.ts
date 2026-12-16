import { extension } from "./paths";

export const FILE_KINDS = ["photo", "video", "audio", "document", "archive", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const BY_EXTENSION: Record<string, FileKind> = {};
const add = (kind: FileKind, list: string) => {
  for (const ext of list.split(" ")) BY_EXTENSION[ext] = kind;
};
add("photo", "jpg jpeg png gif webp heic heif avif bmp tif tiff svg raw cr2 cr3 nef arw dng orf rw2 jfif");
add("video", "mp4 m4v mov mkv webm avi wmv flv 3gp 3g2 mts m2ts ts mpg mpeg vob");
add("audio", "mp3 m4a aac wav flac ogg oga opus wma amr mid midi");
add(
  "document",
  "pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt md csv tsv json xml html htm epub mobi pages numbers key psd ai indd",
);
add("archive", "zip rar 7z tar gz tgz bz2 xz zst iso dmg apk");

/** Decides a file's kind from its MIME type first, then its extension. */
export function kindOf(name: string, mime?: string): FileKind {
  if (mime) {
    if (mime.startsWith("image/")) return "photo";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
  }
  return BY_EXTENSION[extension(name)] ?? (mime?.startsWith("text/") ? "document" : "other");
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  "3gp": "video/3gpp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
};

/** Best-guess MIME type when the browser gives none. */
export function mimeOf(name: string, given?: string): string {
  if (given && given !== "application/octet-stream") return given;
  return MIME_BY_EXTENSION[extension(name)] ?? "application/octet-stream";
}

/** Whether the browser can show this file inline without converting it. */
export function previewMode(
  name: string,
  mime: string,
): "image" | "heic" | "video" | "audio" | "pdf" | "text" | "none" {
  const ext = extension(name);
  if (ext === "heic" || ext === "heif") return "heic";
  if (
    mime.startsWith("image/") &&
    ext !== "tif" &&
    ext !== "tiff" &&
    !["raw", "cr2", "nef", "arw", "dng"].includes(ext)
  )
    return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("text/") || ["json", "md", "csv", "log", "xml"].includes(ext)) return "text";
  return "none";
}
