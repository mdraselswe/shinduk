import { androidShell } from "./android";
import { AndroidFolder } from "./android-files";

/**
 * The whole-phone backup in the Android app (docs/apps.md): one "All files
 * access" switch, then the folders the person ticks, read by their place.
 */

/** The first version of the Android app that can. */
const ANDROID_SINCE = 4;

export interface PhoneFolder {
  /** What it is: camera, screenshots, whatsapp, telegram, pictures, movies, download, documents, recordings, music. */
  key: string;
  tree: string;
  doc: string;
  name: string;
}

const app = async () => {
  const android = androidShell();
  return android && (await android.call("hello")).version >= ANDROID_SINCE ? android : null;
};

/** Null outside the Android app, or in one too old for it. */
export async function phoneStorage(): Promise<{ allowed: boolean; settings: boolean } | null> {
  return (await (await app())?.call("storage")) ?? null;
}

/** Opens Android's switch for it; true once it is on. */
export async function allowPhoneStorage(): Promise<boolean> {
  return (await (await app())?.call("allowStorage")) ?? false;
}

export async function phoneFolders(): Promise<PhoneFolder[]> {
  return (await (await app())?.call("phoneFolders")) ?? [];
}

/** Remembers a ticked folder and gives it in the shape the upload engine reads. */
export async function keepPhoneFolder(folder: PhoneFolder): Promise<FileSystemDirectoryHandle> {
  const android = await app();
  if (!android) throw new DOMException("Not in the Android app", "NotAllowedError");
  const kept = await android.call("keepPhoneFolder", { tree: folder.tree });
  return new AndroidFolder(kept.tree, kept.doc, kept.name) as unknown as FileSystemDirectoryHandle;
}

/** Folders inside another ticked one are read with it. Pure. */
export function withoutNested<T extends Pick<PhoneFolder, "doc">>(folders: readonly T[]): T[] {
  return folders.filter((f) => !folders.some((other) => other !== f && f.doc.startsWith(`${other.doc}/`)));
}
