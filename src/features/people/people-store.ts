"use client";

import { libraryDb, type FaceEntry, type FileEntry, type PersonEntry } from "@/features/library";
import { readStorage, writeStorage } from "@/lib/storage";
import { addToMean, closest, MAYBE_SAME, mergeMeans, similarity } from "./match";
import type { FoundFace } from "./faces.worker";

/**
 * People live on this device only: faces, their descriptors and names are
 * never sent anywhere, and are not part of the index backup. Another device
 * finds the same people by itself.
 */

/** Bumped when the models or settings change, so photos are looked at again. */
export const FACE_MODEL_VERSION = 1;
/** A person shows up once they are in this many photos (or have a name). */
export const MIN_PHOTOS = 2;

const PREF = "shinduk.people";
const prefListeners = new Set<() => void>();

export function peopleEnabled(): boolean {
  return readStorage<string>(PREF, "on") !== "off";
}

export function setPeopleEnabled(on: boolean): void {
  writeStorage(PREF, on ? "on" : "off");
  for (const fn of prefListeners) fn();
}

/** For useSyncExternalStore: the People switch, in this tab. */
export function subscribePeoplePref(fn: () => void): () => void {
  prefListeners.add(fn);
  return () => prefListeners.delete(fn);
}

const newId = () => crypto.randomUUID();

/** Saves the faces found in one photo and puts each with the person it looks like (or a new one). */
export async function saveFaces(fileId: string, found: readonly FoundFace[]): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people, db.faceScans], async () => {
    // A photo looked at again replaces its old faces.
    const old = await db.faces.where("fileId").equals(fileId).toArray();
    if (old.length) await removeFaces(old);
    const people = await db.people.toArray();
    const now = Date.now();
    for (const face of found) {
      const id = newId();
      const match = closest(face.embedding, people);
      let personId: string;
      if (match) {
        const p = match.person;
        p.centroid = addToMean(p.centroid, p.faces, face.embedding);
        p.faces += 1;
        await db.people.put(p);
        personId = p.id;
      } else {
        const person: PersonEntry = {
          id: newId(),
          name: null,
          centroid: Float32Array.from(face.embedding),
          faces: 1,
          coverFaceId: id,
          hidden: false,
          createdAt: now,
        };
        people.push(person);
        await db.people.add(person);
        personId = person.id;
      }
      await db.faces.add({
        id,
        fileId,
        personId,
        box: face.box,
        score: face.score,
        embedding: face.embedding,
        crop: face.crop,
        at: now,
      });
    }
    await db.faceScans.put({ fileId, version: FACE_MODEL_VERSION, faces: found.length, at: now });
  });
}

/** Takes faces out of their people; a person left with no faces is removed. */
async function removeFaces(faces: readonly FaceEntry[]) {
  const db = libraryDb();
  await db.faces.bulkDelete(faces.map((f) => f.id));
  for (const personId of new Set(faces.map((f) => f.personId))) await recount(personId);
}

/** Recomputes a person's average face, count and cover from their faces. */
async function recount(personId: string) {
  const db = libraryDb();
  const person = await db.people.get(personId);
  if (!person) return;
  const faces = await db.faces.where("personId").equals(personId).toArray();
  if (faces.length === 0) {
    await db.people.delete(personId);
    return;
  }
  let mean: Float32Array<ArrayBuffer> = new Float32Array(faces[0]?.embedding.length ?? 0);
  faces.forEach((f, i) => {
    mean = addToMean(mean, i, f.embedding);
  });
  const cover = faces.some((f) => f.id === person.coverFaceId) ? person.coverFaceId : bestFace(faces).id;
  await db.people.update(personId, { centroid: mean, faces: faces.length, coverFaceId: cover });
}

/** The clearest face: big and confidently found. */
function bestFace(faces: readonly FaceEntry[]): FaceEntry {
  return faces.reduce((best, f) => (f.score * f.box[2] > best.score * best.box[2] ? f : best));
}

export async function renamePerson(personId: string, name: string): Promise<void> {
  await libraryDb().people.update(personId, { name: name.trim() || null });
}

export async function setPersonHidden(personId: string, hidden: boolean): Promise<void> {
  await libraryDb().people.update(personId, { hidden });
}

/** "Same person": moves every face of `from` into `into`. */
export async function mergePeople(into: string, from: string): Promise<void> {
  if (into === from) return;
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people], async () => {
    const [a, b] = await Promise.all([db.people.get(into), db.people.get(from)]);
    if (!a || !b) return;
    await db.faces.where("personId").equals(from).modify({ personId: into });
    await db.people.update(into, {
      centroid: mergeMeans(a.centroid, a.faces, b.centroid, b.faces),
      faces: a.faces + b.faces,
      name: a.name ?? b.name,
      hidden: a.hidden && b.hidden,
    });
    await db.people.delete(from);
  });
}

/** "Not this person": the photos' faces of this person become someone new (each their own). */
export async function removeFromPerson(personId: string, fileIds: readonly string[]): Promise<void> {
  const db = libraryDb();
  const wanted = new Set(fileIds);
  await db.transaction("rw", [db.faces, db.people], async () => {
    const faces = (await db.faces.where("personId").equals(personId).toArray()).filter((f) =>
      wanted.has(f.fileId),
    );
    const now = Date.now();
    for (const face of faces) {
      const person: PersonEntry = {
        id: newId(),
        name: null,
        centroid: face.embedding,
        faces: 1,
        coverFaceId: face.id,
        hidden: false,
        createdAt: now,
      };
      await db.people.add(person);
      await db.faces.update(face.id, { personId: person.id });
    }
    await recount(personId);
  });
}

/** Removes every face and person on this device; photos are looked at again from the start. */
export async function forgetPeople(): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people, db.faceScans], async () => {
    await db.faces.clear();
    await db.people.clear();
    await db.faceScans.clear();
  });
}

export interface PersonSummary {
  person: PersonEntry;
  cover: FaceEntry | null;
  /** Photos of this person, newest first (only kept, non-vault files). */
  files: FileEntry[];
}

/** Faces narrower than this share of the photo are too small to show on their own. */
const CLEAR_FACE = 0.07;
/** At most this many people seen in one photo are shown. */
const SINGLES_SHOWN = 40;

/**
 * Everyone worth showing: named, or in at least MIN_PHOTOS photos. Most photos first.
 * `singles`: instead, people seen in one photo only, with a clear face, biggest face first.
 */
export async function listPeople(
  options: { hidden?: boolean; singles?: boolean } = {},
): Promise<PersonSummary[]> {
  const db = libraryDb();
  const [people, faces, files] = await Promise.all([
    db.people.toArray(),
    db.faces.toArray(),
    db.files
      .where("kind")
      .equals("photo")
      .filter((f) => !f.trashedAt && !f.vault)
      .toArray(),
  ]);
  const byId = new Map(files.map((f) => [f.id, f]));
  const facesOf = new Map<string, FaceEntry[]>();
  for (const face of faces) {
    if (!byId.has(face.fileId)) continue;
    facesOf.set(face.personId, [...(facesOf.get(face.personId) ?? []), face]);
  }
  const out: PersonSummary[] = [];
  for (const person of people) {
    if (Boolean(person.hidden) !== Boolean(options.hidden)) continue;
    const own = facesOf.get(person.id) ?? [];
    const ids = [...new Set(own.map((f) => f.fileId))];
    if (ids.length === 0) continue;
    const main = ids.length >= MIN_PHOTOS || Boolean(person.name);
    if (options.singles ? main || own.every((f) => f.box[2] < CLEAR_FACE) : !main) continue;
    const cover = own.find((f) => f.id === person.coverFaceId) ?? (own.length ? bestFace(own) : null);
    const list = ids.flatMap((id) => {
      const f = byId.get(id);
      return f ? [f] : [];
    });
    list.sort((a, b) => b.date - a.date);
    out.push({ person, cover, files: list });
  }
  if (options.singles) {
    const size = (p: PersonSummary) => p.cover?.box[2] ?? 0;
    return out.sort((a, b) => size(b) - size(a)).slice(0, SINGLES_SHOWN);
  }
  out.sort(
    (a, b) =>
      Number(Boolean(b.person.name)) - Number(Boolean(a.person.name)) || b.files.length - a.files.length,
  );
  return out;
}

/** Other people who look a lot like this one: "Same person?" suggestions. */
export function lookAlikes(person: PersonEntry, others: readonly PersonSummary[]): PersonSummary[] {
  return others
    .filter((o) => o.person.id !== person.id)
    .map((o) => ({ o, score: similarity(person.centroid, o.person.centroid) }))
    .filter((x) => x.score >= MAYBE_SAME)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.o);
}

/** How far the look-through has got: photos looked at, out of all photos. */
export async function scanProgress(): Promise<{ done: number; total: number; faces: number }> {
  const db = libraryDb();
  let faces = 0;
  const [done, total] = await Promise.all([
    db.faceScans
      .filter((s) => {
        if (s.version !== FACE_MODEL_VERSION) return false;
        faces += s.faces;
        return true;
      })
      .count(),
    db.files
      .where("kind")
      .equals("photo")
      .filter((f) => !f.trashedAt && !f.vault)
      .count(),
  ]);
  return { done: Math.min(done, total), total, faces };
}
