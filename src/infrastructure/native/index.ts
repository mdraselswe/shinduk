import { androidShell } from "./android";
import { desktopShell } from "./desktop";

/** In one of the installed apps (docs/adr/0012), where a backup goes on after the window is closed. */
export const inApp = (): boolean => desktopShell() !== null || androidShell() !== null;

export { androidShell, type AndroidMediaInfo, type AndroidShell } from "./android";
export { AndroidFile, forgetFolder, inMemory, reviveFolder } from "./android-files";
export { prepareAndroid } from "./android-browser";
export { askToChange, canChangeFolders, doneRestoring, pickFolderToFill } from "./changes";
export { desktopShell, type DesktopShell, type ShellStatus } from "./desktop";
