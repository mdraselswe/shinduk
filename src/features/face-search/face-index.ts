/**
 * The faces of the photos in a public link, as one block of bytes: which file
 * each face is in, and its descriptor squeezed to a byte a number (with a
 * scale of its own, which keeps likeness to within a hundredth). It is
 * encrypted with the link's key before it leaves the device (docs/adr/0017).
 * Layout: length of the header (4 bytes), the header (JSON), the descriptors.
 */

/** Descriptors of different models can't be compared: change this with the model. */
export const FACE_SEARCH_MODEL = "faceres-1";
/** About 11 000 faces. The relay takes a little more, for the encryption. */
export const MAX_INDEX_BYTES = 12 * 1024 * 1024;

/** Every file looked at, with its faces; a photo without any has an empty list. */
export type FaceIndex = Map<string, Float32Array[]>;

interface Header {
  v: 1;
  model: string;
  dim: number;
  /** Each file and how many faces it has, in the order the descriptors follow. */
  files: [string, number][];
  scales: number[];
}

/** Roughly what these faces take, so a build can stop before the relay says no. */
export const indexBytes = (files: number, faces: number, dim = 1024) => 100 + files * 32 + faces * (dim + 12);

export function encodeIndex(index: ReadonlyMap<string, readonly Float32Array[]>): Uint8Array<ArrayBuffer> {
  const all = [...index.values()].flat();
  const dim = all[0]?.length ?? 0;
  const scales: number[] = [];
  const values = new Int8Array(all.length * dim);
  all.forEach((vector, n) => {
    let max = 0;
    for (const v of vector) max = Math.max(max, Math.abs(v));
    const scale = max / 127 || 1;
    scales.push(scale);
    for (let i = 0; i < dim; i += 1) values[n * dim + i] = Math.round((vector[i] ?? 0) / scale);
  });
  const header: Header = {
    v: 1,
    model: FACE_SEARCH_MODEL,
    dim,
    files: [...index].map(([id, faces]) => [id, faces.length]),
    scales,
  };
  const head = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + values.length);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(new Uint8Array(values.buffer), 4 + head.length);
  return out;
}

/** Null when the bytes are not an index made with this model. */
export function decodeIndex(bytes: Uint8Array): FaceIndex | null {
  try {
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as Header;
    if (header.v !== 1 || header.model !== FACE_SEARCH_MODEL) return null;
    const values = new Int8Array(bytes.buffer, bytes.byteOffset + 4 + length, bytes.byteLength - 4 - length);
    const index: FaceIndex = new Map();
    let n = 0;
    for (const [id, count] of header.files) {
      const faces: Float32Array[] = [];
      for (let f = 0; f < count; f += 1, n += 1) {
        const scale = header.scales[n];
        if (scale === undefined || (n + 1) * header.dim > values.length) return null;
        const vector = new Float32Array(header.dim);
        for (let i = 0; i < header.dim; i += 1) vector[i] = (values[n * header.dim + i] ?? 0) * scale;
        faces.push(vector);
      }
      index.set(id, faces);
    }
    return index;
  } catch {
    return null;
  }
}
