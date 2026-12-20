import path from "node:path";

/** The only site this app opens, and the only one its powers are given to. */
export const SITE = "https://shinduk.shojashapta.com";

/** Is this address part of the Shinduk site? Pure, for tests. */
export function isOurs(url, site = SITE) {
  try {
    return new URL(url).origin === new URL(site).origin;
  } catch {
    return false;
  }
}

/** Links that may open in the person's own browser. Pure, for tests. */
export function opensOutside(url) {
  try {
    return ["https:", "mailto:", "tg:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** What the page may use. Everything else (camera, location, USB…) is refused. */
const ALLOWED = new Set([
  "clipboard-sanitized-write",
  "fullscreen",
  "notifications",
  "persistent-storage",
  "background-sync",
]);

/** A yes to changing files in the folder of this name, until a time. The page knows only its name. */
function insideAllowed(filePath, allowed) {
  if (Date.now() > allowed.until || typeof filePath !== "string") return false;
  // A whole drive is called "D:" or "D:\\".
  if (/^[A-Za-z]:\\?$/.test(allowed.folder)) return filePath.startsWith(allowed.folder);
  return filePath.split(/[\\/]/).includes(allowed.folder);
}

/**
 * Standing permissions. Reading a folder stays allowed between starts: the page
 * only ever holds a folder the person chose in the system's own folder window.
 * Changing files in it ("Free up space", restoring) is allowed only for the folders in `allowed`,
 * after the person said yes in a window of ours. Saving a file is fine: the save
 * window leaves an empty file, so `isFresh` says yes to it and no to any file
 * that already holds something.
 */
export function standingPermission(permission, details = {}, allowed = [], isFresh = () => false) {
  if (permission === "fileSystem")
    return (
      details.fileAccessType === "readable" ||
      allowed.some((yes) => insideAllowed(details.filePath, yes)) ||
      (details.isDirectory === false && isFresh(details.filePath))
    );
  return ALLOWED.has(permission);
}

/**
 * Chromium keeps web pages out of a few folders. A person who picks their whole
 * Documents, Desktop or a second drive here means it. System folders, the
 * system drive and the whole home folder stay closed: they hold keys and
 * passwords (.ssh, browser profiles). Pure, for tests.
 */
export function mayBackUp(picked, { own, systemRoot }, pathApi = path) {
  const folder = pathApi.resolve(picked);
  const { root } = pathApi.parse(folder);
  if (folder === root) return root.toLowerCase() !== pathApi.parse(systemRoot).root.toLowerCase();
  const same = (other) =>
    pathApi === path.win32 ? other.toLowerCase() === folder.toLowerCase() : other === folder;
  return own.filter(Boolean).some((dir) => same(pathApi.resolve(dir)));
}

/** Time to load the page again, so a window open for weeks gets new versions? Pure, for tests. */
export function shouldRefresh({ loadedAt, now, visible, busy, every = 12 * 60 * 60_000 }) {
  return !visible && !busy && now - loadedAt >= every;
}

/** The status the page sends, cut down to what the tray uses. */
export function cleanStatus(value) {
  const status = value && typeof value === "object" ? value : {};
  return {
    lang: status.lang === "bn" ? "bn" : "en",
    uploading: status.uploading === true,
    text: typeof status.text === "string" ? status.text.slice(0, 120) : "",
  };
}
