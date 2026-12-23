/** Saves a file made in the browser. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Bigger than this, the browser is asked where to save and the bytes go straight to the disk. */
export const STREAM_OVER = 64 * 1024 * 1024;

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;

/**
 * Saves a stream as a file. Call it straight from a click: a big file asks for
 * its place first, where the browser can (Chrome, Edge and the desktop app).
 * False when the person closed that question.
 */
export async function saveStream(
  open: () => ReadableStream<Uint8Array>,
  file: { name: string; size: number; type: string },
): Promise<boolean> {
  const { showSaveFilePicker } = window as unknown as { showSaveFilePicker?: SavePicker };
  if (file.size > STREAM_OVER && showSaveFilePicker) {
    let handle: FileSystemFileHandle | null = null;
    try {
      handle = await showSaveFilePicker.call(window, { suggestedName: file.name });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
      // Not allowed here: saved the usual way.
    }
    if (handle) {
      await open().pipeTo(await handle.createWritable());
      return true;
    }
  }
  const blob = await new Response(open()).blob();
  saveBlob(new Blob([blob], { type: file.type }), file.name);
  return true;
}
