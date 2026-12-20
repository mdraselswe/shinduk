import type { Config, Human } from "@vladmandic/human";
import { FACE_MODELS, MODELS_MISSING } from "./models";

/**
 * The faces worker: finds faces in a photo thumbnail and describes each one
 * with the Human library (MIT), off the page's main thread. The library and
 * its three models (about 10 MB) are served from this site under /models/human/
 * and load only when People is in use; nothing leaves the device.
 */

export type FacesRequest = { id: number; type: "faces"; image: Blob };

export interface FoundFace {
  box: [number, number, number, number];
  score: number;
  embedding: Float32Array;
}

export type FacesResponse =
  { id: number; type: "result"; faces: FoundFace[] } | { id: number; type: "error"; message: string };

const scope = self as unknown as {
  location: Location;
  postMessage: (message: FacesResponse) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<FacesRequest>) => void) => void;
};

/** Faces smaller than this share of the thumbnail are too blurry to tell apart. */
const MIN_FACE = 0.06;

let human: Promise<Human> | null = null;

function config(backend: "webgl" | "cpu"): Partial<Config> {
  return {
    modelBasePath: new URL("/models/human/", scope.location.origin).href,
    backend,
    cacheModels: true,
    debug: false,
    warmup: "none",
    filter: { enabled: false },
    face: {
      enabled: true,
      detector: {
        modelPath: "blazeface.json",
        rotation: false,
        maxDetected: 12,
        minConfidence: 0.6,
        return: false,
      },
      // The mesh lines the face up first: without it, odd shapes pass as faces with look-alike descriptors.
      mesh: { enabled: true, modelPath: "facemesh.json" },
      iris: { enabled: false },
      description: { enabled: true, modelPath: "faceres.json" },
      emotion: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
      attention: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    gesture: { enabled: false },
    segmentation: { enabled: false },
  } as Partial<Config>;
}

async function start(): Promise<Human> {
  const url = new URL("/models/human/human.esm.js", scope.location.origin).href;
  const mod = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ url)) as {
    Human: new (config: Partial<Config>) => Human;
  };
  const open = async (backend: "webgl" | "cpu") => {
    const h = new mod.Human(config(backend));
    await h.load();
    return h;
  };
  // No WebGL in workers here: the CPU is slower, but it works.
  const h = await open("webgl").catch(() => open("cpu"));
  // load() only logs a model that did not arrive, and detect() would then wait forever.
  const loaded = new Set(h.models.stats().modelStats.flatMap((m) => (m.loaded ? [m.name] : [])));
  if (!FACE_MODELS.every((name) => loaded.has(name))) throw new Error(MODELS_MISSING);
  return h;
}

async function faces(blob: Blob): Promise<FoundFace[]> {
  const h = await (human ??= start().catch((error: unknown) => {
    human = null;
    throw error;
  }));
  const image = await createImageBitmap(blob);
  try {
    const result = await h.detect(image);
    const found: FoundFace[] = [];
    for (const face of result.face) {
      const [x = 0, y = 0, w = 0, hh = 0] = face.boxRaw;
      if (!face.embedding?.length || Math.max(w, hh) < MIN_FACE) continue;
      const box: [number, number, number, number] = [x, y, w, hh];
      found.push({
        box,
        score: face.score,
        embedding: Float32Array.from(face.embedding),
      });
    }
    return found;
  } finally {
    image.close();
  }
}

scope.addEventListener("message", (event) => {
  const { id, image } = event.data;
  faces(image).then(
    (found) => scope.postMessage({ id, type: "result", faces: found }),
    (error: unknown) =>
      scope.postMessage({
        id,
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      }),
  );
});
