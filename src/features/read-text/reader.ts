import type { Worker } from "tesseract.js";
import { READ_LANGUAGES } from "./models";
import { readingSize, tidyText } from "./text";

/**
 * Reads the words in a picture with Tesseract (Apache-2.0), on this device and
 * off the page's main thread. It and its languages (about 8 MB) come from this
 * site under /models/ocr/, and only when somebody asks for it.
 */

/** Nobody asked for so long: the worker's memory (over 100 MB) is given back. */
const REST_MS = 60_000;

let worker: Promise<Worker> | null = null;
let resting: ReturnType<typeof setTimeout> | undefined;
let turn: Promise<unknown> = Promise.resolve();

async function start(): Promise<Worker> {
  const { createWorker, OEM } = await import("tesseract.js");
  const place = new URL("/models/ocr", window.location.origin).href;
  return createWorker([...READ_LANGUAGES], OEM.LSTM_ONLY, {
    workerPath: `${place}/worker.min.js`,
    corePath: place,
    langPath: place,
    // They are packed, but without ".gz" in the name, which download managers would take over.
    gzip: false,
    workerBlobURL: false,
    // The browser's own cache has them.
    cacheMethod: "none",
    errorHandler: (error: unknown) => console.warn("Reading text:", error),
  });
}

function rest() {
  const done = worker;
  worker = null;
  void done?.then((w) => w.terminate()).catch(() => undefined);
}

/** Upright and not bigger than needed. */
async function prepared(picture: Blob): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(picture);
  try {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, readingSize(image.width, image.height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no-canvas");
    // A see-through picture would be read as black on black.
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    image.close();
  }
}

/** The words in a picture; "" when there are none. One picture at a time. */
export function readText(picture: Blob): Promise<string> {
  const next = turn.then(async () => {
    clearTimeout(resting);
    try {
      worker ??= start();
      const ready = await worker;
      const { data } = await ready.recognize(await prepared(picture));
      return tidyText(data.text);
    } catch (error) {
      // A worker that failed to start (no internet) must not be kept.
      rest();
      throw error;
    } finally {
      resting = setTimeout(rest, REST_MS);
    }
  });
  turn = next.catch(() => undefined);
  return next;
}
