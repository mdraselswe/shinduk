/**
 * Puts JPEG pictures on the pages of a PDF, as they are: the bytes go in
 * unchanged, so nothing is lost and no library is needed.
 */

export interface JpegInfo {
  width: number;
  height: number;
  /** 1 grey, 3 colour, 4 CMYK. */
  channels: number;
}

/** A picture's size from its header; null when it isn't a JPEG. Pure. */
export function jpegInfo(bytes: Uint8Array): JpegInfo | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 10 <= bytes.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    // Filler between segments.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Start of frame, but not the tables that share its range (DHT, JPG, DAC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        height: view.getUint16(at + 5),
        width: view.getUint16(at + 7),
        channels: view.getUint8(at + 9),
      };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** A place on the page in points (1/72 inch), from the bottom left. */
export interface PdfPicture {
  jpeg: Uint8Array;
  x: number;
  y: number;
  width: number;
  height: number;
}

const COLOURS: Record<number, string> = { 1: "/DeviceGray", 3: "/DeviceRGB" };

/** One page with pictures on it. */
export function jpegPdf(page: { width: number; height: number }, pictures: readonly PdfPicture[]): Blob {
  const text = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const starts: number[] = [];
  let at = 0;
  const add = (piece: string | Uint8Array) => {
    const bytes = typeof piece === "string" ? text.encode(piece) : new Uint8Array(piece);
    parts.push(bytes);
    at += bytes.byteLength;
  };
  const object = (...pieces: (string | Uint8Array)[]) => {
    starts.push(at);
    add(`${String(starts.length)} 0 obj\n`);
    pieces.forEach(add);
    add("\nendobj\n");
  };
  const n = (value: number) => String(Number(value.toFixed(3)));

  add("%PDF-1.4\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  // Objects 1 to 4 are the frame; the pictures follow.
  const names = pictures.map((_, i) => `/P${String(i)} ${String(i + 5)} 0 R`).join(" ");
  object(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page.width)} ${n(page.height)}] /Contents 4 0 R /Resources << /XObject << ${names} >> >> >>`,
  );
  const drawing = pictures
    .map((p, i) => `q ${n(p.width)} 0 0 ${n(p.height)} ${n(p.x)} ${n(p.y)} cm /P${String(i)} Do Q`)
    .join("\n");
  object(`<< /Length ${String(drawing.length)} >>\nstream\n${drawing}\nendstream`);
  for (const { jpeg } of pictures) {
    const info = jpegInfo(jpeg);
    const colours = info && COLOURS[info.channels];
    if (!info || !colours) throw new Error("not-a-jpeg");
    object(
      `<< /Type /XObject /Subtype /Image /Width ${String(info.width)} /Height ${String(info.height)} /ColorSpace ${colours} /BitsPerComponent 8 /Filter /DCTDecode /Length ${String(jpeg.byteLength)} >>\nstream\n`,
      jpeg,
      "\nendstream",
    );
  }
  const table = at;
  add(
    `xref\n0 ${String(starts.length + 1)}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, "0")} 00000 n \n`).join("")}`,
  );
  add(`trailer\n<< /Size ${String(starts.length + 1)} /Root 1 0 R >>\nstartxref\n${String(table)}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
