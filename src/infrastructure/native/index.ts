import { androidShell } from "./android";

/**
 * What the installed apps add to the page (docs/adr/0012). The desktop app
 * (desktop/src/preload.cjs) puts this on `window`; in a browser there is none.
 */
export interface DesktopShell {
  platform: string;
  /** Does Shinduk start with the computer? */
  getAutostart(): Promise<boolean>;
  setAutostart(on: boolean): Promise<boolean>;
  /** One line for the tray, and whether files are going up (the computer stays awake meanwhile). */
  setStatus(status: ShellStatus): void;
  /** Asks in a window of its own whether files in the folder of this name may be deleted, for a few minutes. */
  allowDeleting(folder: string): Promise<boolean>;
}

export interface ShellStatus {
  lang: string;
  uploading: boolean;
  text: string;
}

declare global {
  interface Window {
    shindukDesktop?: DesktopShell;
  }
}

/** The desktop app around this page, if it runs in one. */
export function desktopShell(): DesktopShell | null {
  return typeof window === "undefined" ? null : (window.shindukDesktop ?? null);
}

/** In one of the installed apps, where a backup goes on after the window is closed. */
export const inApp = (): boolean => desktopShell() !== null || androidShell() !== null;

export { androidShell, type AndroidMediaInfo, type AndroidShell } from "./android";
export { AndroidFile, forgetFolder, inMemory, reviveFolder } from "./android-files";
export { prepareAndroid } from "./android-browser";
