import { androidShell } from "./android";
import { AndroidFolder } from "./android-files";
import { desktopShell } from "./desktop";

/**
 * Changing files in a folder: deleting backed-up ones, putting files back.
 * Shinduk only ever keeps the right to read; each change is asked for, and the
 * right to it ends by itself.
 */

type WritableFolder = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
};
type FolderWindow = (options: {
  id: string;
  mode: "read" | "readwrite";
}) => Promise<FileSystemDirectoryHandle>;

/** The first version of the Android app that can change files. */
const ANDROID_SINCE = 3;

/** Can files be put into folders and deleted from them here? Apps from before this can't. */
export async function canChangeFolders(): Promise<boolean> {
  const android = androidShell();
  if (android) return (await android.call("hello")).version >= ANDROID_SINCE;
  const desktop = desktopShell();
  if (desktop) return desktop.allowRestoring !== undefined;
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** Asks the person; false when they said no. */
export async function askToChange(
  folder: FileSystemDirectoryHandle,
  what: "delete" | "restore",
): Promise<boolean> {
  if (folder instanceof AndroidFolder) {
    const ask = { tree: folder.tree, delete: what === "delete" };
    return (await androidShell()?.call("allowChanges", ask)) ?? false;
  }
  // The desktop app asks in its own window; after a yes the folder may be changed for a while.
  const desktop = desktopShell();
  if (desktop) {
    const asked =
      what === "delete" ? desktop.allowDeleting(folder.name) : desktop.allowRestoring?.(folder.name);
    if (!(await asked)) return false;
  }
  const { queryPermission, requestPermission } = folder as WritableFolder;
  if (!requestPermission) return true;
  if ((await queryPermission?.call(folder, { mode: "readwrite" })) === "granted") return true;
  return (await requestPermission.call(folder, { mode: "readwrite" })) === "granted";
}

/** The right to put files back ends with the work. */
export function doneRestoring(): void {
  void desktopShell()?.endRestoring?.();
}

/** The person chooses where files go. Null when they closed the window or said no. */
export async function pickFolderToFill(): Promise<FileSystemDirectoryHandle | null> {
  const android = androidShell();
  if (android) {
    const place = await android.call("pickFolder", { change: true });
    return place
      ? (new AndroidFolder(place.tree, place.doc, place.name) as unknown as FileSystemDirectoryHandle)
      : null;
  }
  const open = (window as unknown as { showDirectoryPicker?: FolderWindow }).showDirectoryPicker;
  if (!open) return null;
  try {
    if (!desktopShell()) return await open({ id: "shinduk-restore", mode: "readwrite" });
    const folder = await open({ id: "shinduk-restore", mode: "read" });
    return (await askToChange(folder, "restore")) ? folder : null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}
