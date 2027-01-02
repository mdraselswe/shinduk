# Installable apps

The web app does the backing up. The apps around it keep it running when no browser is open ([ADR 0012](adr/0012-auto-sync.md)). They open the live site, so a change to the web app reaches them without a new installer.

## Desktop (`desktop/`)

Electron, for Windows, macOS and Linux. It is a package of its own with its own lock file.

| File                   | What it does                                                              |
| ---------------------- | ------------------------------------------------------------------------- |
| `src/main.mjs`         | Window, tray, permissions, updates, retry while offline                   |
| `src/policy.mjs`       | The rules: which site, which permissions, which folders (tested)          |
| `src/autostart.mjs`    | Starting with the computer, hidden in the tray                            |
| `src/preload.cjs`      | What the page gets: `window.shindukDesktop` (`src/infrastructure/native`) |
| `src/strings.mjs`      | Tray and dialog texts, English and Bangla                                 |
| `electron-builder.yml` | Installers and file names                                                 |

```powershell
pnpm -C desktop install
pnpm -C desktop test
$env:SHINDUK_URL = "http://localhost:3000"; pnpm -C desktop start
```

Without `SHINDUK_URL` it opens the live site. An installed app ignores that variable.

Rules worth knowing:

- The page may read a folder only after the person chose it in the system's folder window; that lasts between starts. Deleting files ("Free up space") asks in a window of the app and is allowed for ten minutes, in that folder only. Putting a folder back asks the same way and is allowed until it is done.
- Closing the window keeps Shinduk in the tray. Quit is in the tray menu.
- On a plugged-in computer, sleep waits while files are going up.
- Windows and the Linux AppImage update themselves. macOS allows that only for signed apps, so there the tray offers the download page; the `.deb` is updated by hand too.
- The AppImage needs FUSE 2. Newer Ubuntu leaves it out: `sudo apt install libfuse2t64`, or use the `.deb`.
- Nothing is signed with a paid certificate. Windows SmartScreen and macOS Gatekeeper ask once; the download card says what to press.

## Android (`android/`)

A WebView around the live site, in Kotlin. It is installed by hand from the download card; it isn't in the Play Store. Android 10 or later.

| File              | What it does                                                                          |
| ----------------- | ------------------------------------------------------------------------------------- |
| `Page.kt`         | The one WebView, shared by the window and the background work                         |
| `Bridge.kt`       | What the page may ask of the phone; describes the messages                            |
| `Files.kt`        | Chosen folders: listing, reading, hashes, thumbnails; deleting and adding after a yes |
| `Storage.kt`      | The whole phone: All files access, the usual folders, ticked folders read by place    |
| `Finger.kt`       | The phone's finger or face window, for the app lock                                   |
| `Saves.kt`        | Saving to Downloads/Shinduk and sharing                                               |
| `Inbox.kt`        | Files other apps shared, and scans, until they are sent (docs/adr/0016)               |
| `Scanner.kt`      | Google's document scanner: is it there, its window, its pages                         |
| `Schedule.kt`     | When to look: new photos, every so often, after a restart, when the internet is back  |
| `Look.kt`         | Has anything in the folders changed? If not, the page stays closed                    |
| `Workers.kt`      | The background work itself, with its notification                                     |
| `MainActivity.kt` | The window, the folder window, the permission questions                               |

The page's side is `src/infrastructure/native/android*.ts`. It gives the phone's folders the shape of the browser's own, so the upload engine is the same one. The app offers its bridge only to the Shinduk site, and reads only the folders the person chose. It keeps no right to change them: "Free up space" asks in a window of the app, and Android's folder window then gives the right to write while the app's window lives. The light copy of a photo (ADR 0015) is made by the phone in the same decoding as its thumbnail. Files put back have a name ending in `.shinduk.part` until they are whole.

A page newer than the app must not ask for what the app doesn't have: `canChangeFolders` in `src/infrastructure/native/changes.ts` looks at its version, and so do the app lock (`finger.ts`, version 4) and the whole-phone backup (`phone-storage.ts`, version 4).

"Back up the whole phone" (ADR 0013) asks for Android's "All files access" once, then for the folders to tick. A ticked folder is a `file:` address; the app reads only inside it. On Android 10 the older storage permission takes its place. Outside the Play Store this permission is the person's own choice; the store allows it only for file managers.

There is no Android SDK to install: GitHub builds it. `android/test/background.py` runs it on an emulator with a small page in place of the web app, and checks that work goes on with the app closed, the screen off, no network, only while charging and after a restart, that a page that crashed is opened again, that the back button closes a dialog before it leaves, that files are changed only after a yes, and that a folder ticked for the whole-phone backup is read, and nothing outside it. Phone makers add battery savers of their own that an emulator doesn't have; the card on the Backup screen asks for leave to run in the background.

### Signing

Android installs an update only if the same key signed it. A lost key means everybody has to uninstall first, so keep a copy somewhere safe. The key is never in the repository. The release reads two GitHub secrets: `ANDROID_KEYSTORE_BASE64` (a PKCS12 file with the alias `shinduk`) and `ANDROID_KEYSTORE_PASSWORD`. The certificate's SHA-256, to check an APK with `apksigner verify --print-certs`: `fd80ee0c0ce6c85c35b2e50bbe9159b75a9306ccb4d83154f603a6063a55c6f2`.

## Releasing

1. Raise `version` in `desktop/package.json`, and `versionCode` and `versionName` in `android/app/build.gradle.kts`. Commit.
2. Push a tag with the same number: `git tag v0.2.0`, then `git push origin v0.2.0`.

3. When the release is out, set `site.apps.androidVersion` to the new `versionCode` and deploy the site: older Android apps then offer the download. Put what is new in `NEWS` (`src/features/app-update/update.ts`, texts in every language). Raise `site.apps.desktopVersion` too, but only when the desktop app itself changed: people with an older one are asked to download it.

The notice (`src/features/app-update`) comes up on any screen of an older installed app and takes the person to the file for their device, with the steps to install it. "Later" keeps it away for `features.updateNotice.snoozeDays` days. It is part of the website, so apps that are already out show it too. Windows and Linux also update themselves when the app is quit. The desktop version is read from Electron's user agent (`Shinduk/0.5.0`).

`.github/workflows/apps.yml` builds everything on GitHub's runners and publishes a release. The download links (`site.apps` in `src/config/site.ts`) always point at the latest one, so keep the file names. Pull requests that touch an app build it without publishing.
