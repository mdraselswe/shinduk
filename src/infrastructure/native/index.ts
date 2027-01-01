import { androidShell } from "./android";
import { desktopShell } from "./desktop";

/** In one of the installed apps (docs/adr/0012), where a backup goes on after the window is closed. */
export const inApp = (): boolean => desktopShell() !== null || androidShell() !== null;

export { androidShell, type AndroidMediaInfo, type AndroidShell } from "./android";
export { AndroidFile, forgetFolder, inMemory, reviveFolder } from "./android-files";
export { prepareAndroid } from "./android-browser";
export { answerBack } from "./back";
export { askToChange, canChangeFolders, doneRestoring, pickFolderToFill } from "./changes";
export { askFinger, enrolFinger, fingerSupported, hideInRecents, type FingerWords } from "./finger";
export {
  canScan,
  dropInbox,
  inboxFiles,
  inboxOf,
  onInbox,
  openInbox,
  scanPaper,
  type InboxFile,
} from "./inbox";
export { watchShown } from "./shown";
export {
  allowPhoneStorage,
  keepPhoneFolder,
  phoneFolders,
  phoneStorage,
  withoutNested,
  type PhoneFolder,
} from "./phone-storage";
export { desktopShell, type DesktopShell, type ShellStatus } from "./desktop";
