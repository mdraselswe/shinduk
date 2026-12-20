/**
 * What the desktop app adds to the page (docs/adr/0012): desktop/src/preload.cjs
 * puts this on `window`; in a browser there is none.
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
  /** The same for putting files back, until `endRestoring`. Missing in versions before 0.3. */
  allowRestoring?(folder: string): Promise<boolean>;
  endRestoring?(): Promise<void>;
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
