import { androidShell, type AndroidEntry } from "./android";
import { AndroidFile } from "./android-files";

/**
 * Files other apps shared with the Android app, and papers it scanned
 * (Inbox.kt). They wait in the app's own space until they are sent or dropped.
 */

/** The first version of the Android app that has an inbox and a scanner. */
const ANDROID_SINCE = 6;
/** Stands where a chosen folder's address would. */
const INBOX = "inbox:/";

/** What the upload queue keeps of such a file: enough to read it again after a restart. */
export type InboxFile = Pick<AndroidEntry, "doc" | "name" | "type" | "size" | "modified">;

const app = async () => {
  const android = androidShell();
  return android && (await android.call("hello")).version >= ANDROID_SINCE ? android : null;
};

export async function inboxFiles(): Promise<InboxFile[]> {
  return (await (await app())?.call("inbox")) ?? [];
}

export async function dropInbox(docs: readonly string[]): Promise<void> {
  if (docs.length) await (await app())?.call("dropInbox", { docs: [...docs] });
}

/** The file itself, read from the phone as it is needed. Its name may be another one than in the inbox. */
export const openInbox = (file: InboxFile): File => new AndroidFile(INBOX, { ...file, dir: false });

/** What to keep of a file so that `openInbox` finds it again; null when it isn't from the inbox. */
export function inboxOf(file: Blob): InboxFile | null {
  if (!(file instanceof AndroidFile) || file.place.tree !== INBOX) return null;
  const { name, type, size, lastModified: modified } = file;
  return { doc: file.place.doc, name, type, size, modified };
}

/** Tells when something came in. */
export function onInbox(listener: () => void): () => void {
  return androidShell()?.on("inbox", listener) ?? (() => undefined);
}

/** Has this phone the document scanner? Null when the app is too old to have an inbox at all. */
export async function canScan(): Promise<boolean | null> {
  const android = await app();
  return android ? android.call("canScan").catch(() => false) : null;
}

/** Opens the scanner. True once a scan is in the inbox, false when the person closed it. */
export async function scanPaper(): Promise<boolean> {
  return (await (await app())?.call("scan")) ?? false;
}
