import type { Page } from "@playwright/test";
import sharp from "sharp";
import type { FileEntry, QueueItem, ShareEntry, Source } from "../../../src/features/library/types.ts";
import type { FileKind } from "../../../src/features/library/kinds.ts";

/**
 * A signed-in app without Telegram: the app opens its local library (IndexedDB)
 * for the last user before Telegram answers, so we fill that library and keep
 * every connection to Telegram and the relay pending. Used by the app tests and
 * by scripts/screenshots.ts. The pictures are drawn here, nobody's photos.
 */

const USER = { id: 1001, firstName: "Nadia", lastName: "Rahman", username: "nadia", premium: true };
export const DB_NAME = `shinduk-library-${String(USER.id)}`;
const DAY = 86_400_000;

/** Small repeatable pseudo-random numbers, so every run draws the same library. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
}

const SKIES: readonly [string, string, string][] = [
  ["#f6c48f", "#e88d67", "#54446b"],
  ["#bfe3f2", "#7fb7d8", "#2c5d63"],
  ["#f9e0c7", "#f0a6a0", "#6b4a6e"],
  ["#cfe8dc", "#8fc1a9", "#2f5d50"],
  ["#1d2b4f", "#3d4f86", "#0d1428"],
  ["#ffe7a8", "#f7b267", "#8c4b3f"],
  ["#d9e4ff", "#a5b9f0", "#3f4f86"],
  ["#f3d9e4", "#d79ab8", "#5b3a57"],
];

function landscape(seed: number): string {
  const r = random(seed * 7919 + 17);
  const [top, mid, ink] = SKIES[seed % SKIES.length] ?? ["#ccc", "#999", "#333"];
  const ridge = (base: number, height: number, opacity: number) => {
    let d = `M0 300 L0 ${String(base)}`;
    for (let x = 0; x <= 300; x += 30) d += ` L${String(x)} ${String(Math.round(base - r() * height))}`;
    return `<path d="${d} L300 300 Z" fill="${ink}" opacity="${String(opacity)}"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs><rect width="300" height="300" fill="url(#s)"/><circle cx="${String(Math.round(60 + r() * 180))}" cy="${String(Math.round(60 + r() * 70))}" r="${String(Math.round(14 + r() * 22))}" fill="#fff" opacity=".75"/>${ridge(190, 70, 0.35)}${ridge(225, 60, 0.6)}${ridge(262, 40, 0.95)}</svg>`;
}

const NAMES: Record<Exclude<FileKind, "photo" | "video">, readonly [string, string][]> = {
  document: [
    ["Tenancy agreement 2025.pdf", "application/pdf"],
    ["Budget 2026.xlsx", "application/vnd.ms-excel"],
    ["Thesis final draft.docx", "application/msword"],
    ["বিদ্যুৎ বিল নভেম্বর.pdf", "application/pdf"],
    ["Passport scan.pdf", "application/pdf"],
    ["notes.txt", "text/plain"],
  ],
  audio: [
    ["Voice note from Abbu.m4a", "audio/mp4"],
    ["Interview recording.mp3", "audio/mpeg"],
  ],
  archive: [["Old laptop backup.zip", "application/zip"]],
  other: [["site-plan.dwg", "application/octet-stream"]],
};

export interface DemoOptions {
  /** Photos and videos in the timeline. */
  media?: number;
  /** An empty library (first run). */
  empty?: boolean;
  /** Put uploads in the queue. */
  uploading?: boolean;
  /** Pictures stored as thumbnails (the rest show their colour). */
  thumbs?: number;
  now?: number;
}

function build(options: DemoOptions) {
  const now = options.now ?? Date.now();
  const r = random(42);
  const source = (id: string, kind: Source["kind"], label: string, extra: Partial<Source> = {}): Source => ({
    id,
    kind,
    label,
    topicId: 1,
    createdAt: now - 400 * DAY,
    lastScanAt: kind === "folder" ? now - 12 * 60_000 : null,
    autoSync: kind === "folder",
    excludes: [],
    ...extra,
  });
  const sources = [
    source("phone", "device", "This phone"),
    source("docs", "folder", "Documents"),
    source("pictures", "folder", "Pictures", { mediaOnly: true }),
  ];
  const files: FileEntry[] = [];
  const file = (n: number, over: Partial<FileEntry> & Pick<FileEntry, "name" | "kind" | "mime" | "path">) => {
    const date = over.date ?? now - Math.floor(r() * 300) * DAY;
    files.push({
      id: `f${String(n)}`,
      sourceId: "docs",
      size: Math.floor(40_000 + r() * 9_000_000),
      modifiedAt: date,
      takenAt: null,
      date,
      hash: null,
      quick: `q${String(n)}`,
      parts: [{ chatId: -100, messageId: n + 1, size: 1 }],
      vault: false,
      uploadedAt: date + DAY / 2 > now ? now - n * 60_000 : date + DAY / 2,
      trashedAt: null,
      favorite: n % 17 === 3,
      ...over,
    });
  };
  const media = options.media ?? 220;
  for (let i = 0; i < media; i += 1) {
    // Bunches of photos, newest first, over about three years.
    const at = now - Math.floor((i / media) ** 1.4 * 1100) * DAY - Math.floor(r() * 10) * 3_600_000;
    const video = i % 11 === 4;
    const d = new Date(at);
    const stamp = d.toISOString().slice(0, 10).replaceAll("-", "");
    const name = video ? `VID_${stamp}_${String(1000 + i)}.mp4` : `IMG_${stamp}_${String(1000 + i)}.jpg`;
    const [, mid] = SKIES[i % SKIES.length] ?? ["", "#999999"];
    file(i, {
      name,
      kind: video ? "video" : "photo",
      mime: video ? "video/mp4" : "image/jpeg",
      sourceId: i % 3 === 0 ? "pictures" : "phone",
      path: `${String(d.getUTCFullYear())}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${name}`,
      size: video ? 40_000_000 + Math.floor(r() * 900_000_000) : 2_000_000 + Math.floor(r() * 5_000_000),
      date: at,
      modifiedAt: at,
      takenAt: at,
      tint: mid,
      width: 4032,
      height: 3024,
      ...(video ? { duration: 20 + Math.floor(r() * 400) } : {}),
    });
  }
  let n = media;
  for (const folder of ["", "Home/", "University/", "Work/Clients/"])
    for (const [kind, list] of Object.entries(NAMES) as [keyof typeof NAMES, [string, string][]][])
      for (const [name, mime] of list) file(n++, { name, mime, kind, path: folder + name });
  for (let i = 0; i < 5; i += 1) {
    const name = `IMG_old_${String(i)}.jpg`;
    file(n++, {
      name,
      kind: "photo",
      mime: "image/jpeg",
      path: name,
      trashedAt: now - i * DAY,
      tint: "#7fb7d8",
    });
  }
  const queue: QueueItem[] = options.uploading
    ? Array.from({ length: 14 }, (_, i) => ({
        id: `u${String(i)}`,
        sourceId: "phone",
        path: `2026/12/IMG_20261218_${String(i)}.jpg`,
        name: `IMG_20261218_${String(i)}.jpg`,
        size: 4_200_000,
        lastModified: now,
        state: i < 6 ? ("done" as const) : i === 6 ? ("failed" as const) : ("paused" as const),
        uploaded: i < 6 ? 4_200_000 : 0,
        attempts: 0,
        error: i === 6 ? "stalled" : null,
        createdAt: now,
        updatedAt: now - i,
      }))
    : [];
  const shares: ShareEntry[] = ["Cox's Bazar album.zip", "Tenancy agreement 2025.pdf", "Eid video.mp4"].map(
    (name, i) => ({
      id: `s${String(i)}`,
      fileIds: ["f1"],
      name,
      size: 18_400_000 * (i + 1),
      url: `https://example.test/s/#${String(i)}`,
      ownerSecret: "x",
      createdAt: now - i * 5 * DAY,
      expiresAt: i === 2 ? now - DAY : now + (6 - i) * DAY,
      maxDownloads: i === 1 ? 3 : null,
      hasPassword: i === 1,
    }),
  );
  const activity = [
    { at: now - 3_600_000, kind: "scan", text: "scan:Documents", count: 4 },
    { at: now - 2 * DAY, kind: "share", text: "share:Cox's Bazar album.zip" },
    { at: now - 3 * DAY, kind: "delete", text: "trash", count: 5 },
  ];
  return options.empty
    ? { files: [], sources: [], queue: [], shares: [], activity: [] }
    : { files, sources, queue, shares, activity };
}

/** Opens the app signed in with a filled library; then use `page.goto` freely. */
export async function openDemoLibrary(page: Page, options: DemoOptions = {}): Promise<void> {
  await page.addInitScript((user) => {
    localStorage.setItem("shinduk.lastUser", JSON.stringify(user));
    localStorage.setItem("shinduk:install-dismissed", String(Date.now()));
    // Telegram never answers: the app keeps browsing the local library.
    class SilentSocket extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readyState = 0;
      binaryType = "arraybuffer";
      send() {
        /* never connected */
      }
      close() {
        /* never connected */
      }
    }
    Object.defineProperty(window, "WebSocket", { value: SilentSocket });
  }, USER);

  await page.goto("/app/");
  await page.waitForFunction(
    async (name) => {
      const dbs = await indexedDB.databases();
      return dbs.some((d) => d.name === name && (d.version ?? 0) >= 20);
    },
    DB_NAME,
    { timeout: 20_000 },
  );

  const data = build(options);
  const pictures = await Promise.all(
    Array.from({ length: 24 }, async (_, i) =>
      (
        await sharp(Buffer.from(landscape(i)))
          .webp({ quality: 80 })
          .toBuffer()
      ).toString("base64"),
    ),
  );
  const now = options.now ?? Date.now();
  await page.evaluate(
    async ({ name, data, pictures, thumbs, now }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(new Error("open failed"));
      });
      const blobs = pictures.map(
        (b64) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/webp" }),
      );
      const tx = db.transaction(
        ["files", "sources", "queue", "shares", "activity", "meta", "thumbs"],
        "readwrite",
      );
      for (const f of data.files) tx.objectStore("files").put(f);
      for (const s of data.sources) tx.objectStore("sources").put(s);
      for (const q of data.queue) tx.objectStore("queue").put(q);
      for (const s of data.shares) tx.objectStore("shares").put(s);
      for (const a of data.activity) tx.objectStore("activity").add(a);
      let i = 0;
      for (const f of data.files) {
        if (f.kind !== "photo" && f.kind !== "video") continue;
        if (i >= thumbs) break;
        tx.objectStore("thumbs").put({ fileId: f.id, blob: blobs[(i * 7) % blobs.length], at: now });
        i += 1;
      }
      const meta: Record<string, unknown> = {
        libraryChatId: -100,
        inviteCode: "SHK-DEMO-0000",
        lastBackupAt: now - 25 * 60_000,
        premium: true,
      };
      for (const [key, value] of Object.entries(meta)) tx.objectStore("meta").put({ key, value });
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(new Error("seed failed"));
      });
      db.close();
    },
    { name: DB_NAME, data, pictures, thumbs: options.thumbs ?? 400, now },
  );
}
