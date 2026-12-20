import { androidShell, type AndroidShell } from "./android";
import { AndroidFolder } from "./android-files";

/**
 * An Android WebView has no folder window, no save window and no share sheet.
 * The app gives them under the browser's own names, so the rest of the code
 * asks for them as it does in Chrome.
 */

interface Saving {
  name: string;
  type?: string;
  share?: boolean;
}

/** A stream into a new file on the phone; `finished` is its address once it is closed. */
function saveStream(shell: AndroidShell, { name, type = "", share = false }: Saving) {
  let save = 0;
  let finish: (uri: string) => void;
  const finished = new Promise<string>((resolve) => (finish = resolve));
  const stream = new WritableStream<Uint8Array | Blob>({
    async start() {
      save = await shell.call("save", { name, type, share });
    },
    async write(chunk) {
      await shell.write(save, chunk instanceof Blob ? new Uint8Array(await chunk.arrayBuffer()) : chunk);
    },
    async close() {
      finish((await shell.call("saved", { save })) ?? "");
    },
    async abort() {
      await shell.call("saved", { save, cancelled: true });
    },
  });
  return { stream, finished };
}

function install(shell: AndroidShell) {
  const give = (target: object, name: string, value: unknown) =>
    Object.defineProperty(target, name, { value, configurable: true, writable: true });

  give(window, "showDirectoryPicker", async () => {
    const folder = await shell.call("pickFolder", { change: false });
    if (!folder) throw new DOMException("Nothing chosen", "AbortError");
    return new AndroidFolder(folder.tree, folder.doc, folder.name);
  });

  // No window to choose a place: saved files go to Downloads/Shinduk.
  give(window, "showSaveFilePicker", (options: { suggestedName?: string } = {}) =>
    Promise.resolve({
      createWritable: () =>
        Promise.resolve(saveStream(shell, { name: options.suggestedName ?? "shinduk" }).stream),
    }),
  );

  give(navigator, "canShare", () => true);
  give(navigator, "share", async (data: ShareData) => {
    const files: string[] = [];
    for (const file of data.files ?? []) {
      const { stream, finished } = saveStream(shell, { name: file.name, type: file.type, share: true });
      await file.stream().pipeTo(stream);
      files.push(await finished);
    }
    const text = [data.text ?? data.title, data.url].filter(Boolean).join("\n");
    await shell.call("share", { text, files });
  });
}

let installed = false;

/** Call once, before anything asks what this browser can do. Does nothing outside the Android app. */
export function prepareAndroid(): void {
  const shell = androidShell();
  if (!shell || installed) return;
  installed = true;
  install(shell);
}
