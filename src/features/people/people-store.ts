"use client";

import {
  eachRow,
  getMeta,
  libraryDb,
  markDirty,
  META,
  PEOPLE_PREF,
  rememberMerged,
  rowsWith,
  sameFace,
  setMeta,
  type FaceEntry,
  type FaceMark,
  type FileEntry,
  type PeopleMarks,
  type PersonEntry,
  type PersonMark,
} from "@/features/library";
import { readStorage, writeStorage } from "@/lib/storage";
import {
  addToMean,
  CLEAR_WIDTH,
  closest,
  MAYBE_SAME,
  mergeMeans,
  similarity,
  thresholdFor,
} from "@/lib/faces/match";
import type { FoundFace } from "@/lib/faces/faces.worker";

/**
 * Faces and their descriptors stay on this device: each device finds faces by
 * itself. Names (and who is hidden or the same person) go to the person's other
 * devices in the index backup, with where those faces are (library/people-marks.ts).
 */

/** Bumped when the models or settings change, so photos are looked at again. */
export const FACE_MODEL_VERSION = 1;
/** A person shows up once they are in this many photos (or have a name). */
export const MIN_PHOTOS = 2;

const prefListeners = new Set<() => void>();

export function peopleEnabled(): boolean {
  return readStorage<string>(PEOPLE_PREF, "on") !== "off";
}

export function setPeopleEnabled(on: boolean): void {
  writeStorage(PEOPLE_PREF, on ? "on" : "off");
  for (const fn of prefListeners) fn();
  // The next index backup then has the names, or no longer has them.
  void markDirty().catch(() => undefined);
}

/** For useSyncExternalStore: the People switch, in this tab. */
export function subscribePeoplePref(fn: () => void): () => void {
  prefListeners.add(fn);
  return () => prefListeners.delete(fn);
}

const newId = () => crypto.randomUUID();

/**
 * Saves the faces found in one photo and puts each with the person it looks like (or a new one).
 * Biggest faces first, and one person at most once per photo, so a group photo never piles up
 * on one name. Small faces need much more likeness and don't move a person's average face.
 */
export async function saveFaces(fileId: string, found: readonly FoundFace[]): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people, db.faceScans, db.meta], async () => {
    // A photo looked at again replaces its old faces.
    const old = await db.faces.where("fileId").equals(fileId).toArray();
    if (old.length) await removeFaces(old);
    const people = await db.people.toArray();
    const now = Date.now();
    const faces = found.map((face) => ({ ...face, id: newId() }));
    // Faces named on another device go to that person; the rest by likeness.
    const named = placeNamed(fileId, faces, people, await knownMarks(), now);
    const rest = faces.filter((f) => !named.some((n) => n.face.id === f.id));
    const placed = [
      ...named,
      ...assign(
        fileId,
        rest,
        people,
        now,
        named.map((n) => n.personId),
      ),
    ];
    for (const { personId, face } of placed) {
      await db.faces.add({
        id: face.id,
        fileId,
        personId,
        box: face.box,
        score: face.score,
        embedding: face.embedding,
        at: now,
      });
    }
    await db.people.bulkPut(people);
    await db.faceScans.put({ fileId, version: FACE_MODEL_VERSION, faces: found.length, at: now });
  });
}

async function knownMarks(): Promise<PersonMark[]> {
  return (await getMeta<PeopleMarks>(META.peopleMarks))?.people ?? [];
}

/** Adds a face to a person in place: their average (clear faces only) and count. */
function addFace(person: PersonEntry, face: { box: FaceEntry["box"]; embedding: Float32Array }) {
  if (face.box[2] >= CLEAR_WIDTH) person.centroid = addToMean(person.centroid, person.faces, face.embedding);
  person.faces += 1;
}

/** Someone named on another device, starting here with their first face. */
function personFromMark(mark: PersonMark, face: { id: string; embedding: Float32Array }, now: number) {
  return {
    id: mark.id,
    name: mark.name,
    centroid: Float32Array.from(face.embedding),
    faces: 1,
    coverFaceId: face.id,
    hidden: mark.hidden,
    createdAt: now,
    updatedAt: mark.updatedAt,
    ...(mark.not ? { not: mark.not } : {}),
  } satisfies PersonEntry;
}

/** The faces of one photo that another device gave a name (changing `people` in place). */
function placeNamed<F extends { id: string; box: FaceEntry["box"]; embedding: Float32Array }>(
  fileId: string,
  faces: readonly F[],
  people: PersonEntry[],
  marks: readonly PersonMark[],
  now: number,
): { personId: string; face: F }[] {
  const out: { personId: string; face: F }[] = [];
  const free = new Set(faces);
  for (const mark of marks) {
    const boxes = mark.faces.filter((m) => m.fileId === fileId).map((m) => m.box);
    if (boxes.length === 0) continue;
    const best = [...free]
      .map((face) => ({ face, overlap: Math.max(...boxes.map((b) => sameFace(b, face.box))) }))
      .filter((x) => x.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap)[0];
    if (!best) continue;
    free.delete(best.face);
    const person = people.find((p) => p.id === mark.id);
    if (person && takenOut(person, fileId, best.face.box)) continue;
    if (person) addFace(person, best.face);
    else people.push(personFromMark(mark, best.face, now));
    out.push({ personId: mark.id, face: best.face });
  }
  return out;
}

/** Was this face taken out of the person by hand, here or on another device? */
const takenOut = (person: Pick<PersonEntry, "not">, fileId: string, box: FaceEntry["box"]) =>
  (person.not ?? []).some((m) => m.fileId === fileId && sameFace(m.box, box) > 0);

/** At most this many taken-out faces are kept for a person, the latest. */
const MAX_TAKEN_OUT = 500;

/** A face as someone of its own. */
function alone(face: FaceEntry, now: number): PersonEntry {
  return {
    id: newId(),
    name: null,
    centroid: face.embedding,
    faces: 1,
    coverFaceId: face.id,
    hidden: false,
    createdAt: now,
  };
}

/** When someone was last changed by hand. */
const changedAt = (p: PersonEntry) => p.updatedAt ?? p.createdAt;
const touched = (p: PersonEntry) => Boolean(p.name) || p.hidden || Boolean(p.updatedAt);
const sameName = (name: string | null) => name?.trim().toLocaleLowerCase() ?? "";

/** Moves every face of one person to another id; that person is made from them when missing. */
async function moveFaces(from: PersonEntry, into: string) {
  const db = libraryDb();
  await db.faces.where("personId").equals(from.id).modify({ personId: into });
  if (!(await db.people.get(into))) await db.people.add({ ...from, id: into });
  await db.people.delete(from.id);
  await recount(into);
}

/**
 * Puts names that came from another device on the faces already found here.
 * Groups nobody named here take the name of the faces in them. A name given
 * on this device stays, unless the other device changed the same person later.
 * Returns whether there was anything to do.
 */
export async function applyPeopleMarks(): Promise<boolean> {
  const db = libraryDb();
  if (!(await getMeta<boolean>(META.peopleMarksNew))) return false;
  await db.transaction("rw", [db.faces, db.people, db.meta], async () => {
    const now = Date.now();
    const known = (await getMeta<PeopleMarks>(META.peopleMarks)) ?? { people: [] };

    // Put together on another device: the same here.
    for (const m of known.merged ?? []) {
      const person = await db.people.get(m.id);
      if (person && m.into !== m.id && m.at >= changedAt(person)) await moveFaces(person, m.into);
    }

    // The same name given on two devices before they knew of each other: one person, under one id.
    for (const mark of known.people) {
      const name = sameName(mark.name);
      if (!name || (await db.people.get(mark.id))) continue;
      const here = await db.people.filter((p) => sameName(p.name) === name).toArray();
      const [twin] = here;
      // The stored list has this device's own people too.
      const there = known.people.filter((p) => sameName(p.name) === name && p.id !== twin?.id);
      if (!twin || here.length > 1 || there.length > 1) continue;
      // Both devices pick the same id: the smaller one.
      if (mark.id < twin.id) {
        await moveFaces(twin, mark.id);
        await rememberMerged(twin.id, mark.id, Math.max(now, changedAt(twin)));
      } else {
        await rememberMerged(mark.id, twin.id, Math.max(now, mark.updatedAt));
      }
    }

    const marks = await knownMarks();
    for (const mark of marks) {
      const person = await db.people.get(mark.id);
      if (person && mark.updatedAt > changedAt(person))
        await db.people.update(mark.id, {
          name: mark.name,
          hidden: mark.hidden,
          updatedAt: mark.updatedAt,
          not: mark.not,
        });
    }

    // Faces taken out of someone on another device come out here too.
    for (const person of await db.people.filter((p) => Boolean(p.not?.length)).toArray()) {
      const photos = [...new Set((person.not ?? []).map((m) => m.fileId))];
      const out = (await db.faces.where("fileId").anyOf(photos).toArray()).filter(
        (f) => f.personId === person.id && takenOut(person, f.fileId, f.box),
      );
      for (const face of out) {
        const someone = alone(face, now);
        await db.people.add(someone);
        await db.faces.update(face.id, { personId: someone.id });
      }
      if (out.length) await recount(person.id);
    }

    // Which faces here are those named there, and how often in each group nobody named.
    const people = new Map((await db.people.toArray()).map((p) => [p.id, p]));
    const photos = [...new Set(marks.flatMap((m) => m.faces.map((f) => f.fileId)))];
    const facesIn = new Map<string, FaceEntry[]>();
    for (const f of await db.faces.where("fileId").anyOf(photos).toArray())
      facesIn.set(f.fileId, [...(facesIn.get(f.fileId) ?? []), f]);
    const goesTo = new Map<string, { face: FaceEntry; mark: PersonMark; overlap: number }>();
    for (const mark of marks) {
      for (const { fileId, box } of mark.faces) {
        for (const face of facesIn.get(fileId) ?? []) {
          const overlap = sameFace(box, face.box);
          const owner = people.get(face.personId);
          if (!overlap || face.fixed || (owner && touched(owner))) continue;
          if (overlap > (goesTo.get(face.id)?.overlap ?? 0)) goesTo.set(face.id, { face, mark, overlap });
        }
      }
    }
    const votes = new Map<string, Map<string, number>>();
    for (const { face, mark } of goesTo.values()) {
      const group = votes.get(face.personId) ?? new Map<string, number>();
      group.set(mark.id, (group.get(mark.id) ?? 0) + 1);
      votes.set(face.personId, group);
    }

    const byId = new Map(marks.map((m) => [m.id, m]));
    const changed = new Set<string>();
    const give = async (face: FaceEntry, mark: PersonMark) => {
      if (!(await db.people.get(mark.id))) await db.people.add(personFromMark(mark, face, now));
      await db.faces.update(face.id, { personId: mark.id });
      changed.add(face.personId).add(mark.id);
    };
    for (const { face, mark } of goesTo.values()) await give(face, mark);
    // The rest of such a group looks like the same person: it follows, one face in each photo.
    for (const [groupId, group] of votes) {
      const [winner] = [...group].sort((a, b) => b[1] - a[1]);
      const mark = winner && byId.get(winner[0]);
      if (!mark) continue;
      const taken = new Set(
        (await db.faces.where("personId").equals(mark.id).toArray()).map((f) => f.fileId),
      );
      for (const face of await db.faces.where("personId").equals(groupId).toArray()) {
        if (face.fixed || taken.has(face.fileId) || takenOut(mark, face.fileId, face.box)) continue;
        taken.add(face.fileId);
        await give(face, mark);
      }
    }
    for (const id of changed) await recount(id);
    await setMeta(META.peopleMarksNew, false);
  });
  return true;
}

/** Photos with faces named on another device and not found here yet: looked at first, so names show up soon. */
export async function photosToNameFirst(): Promise<string[]> {
  const people = new Set(await libraryDb().people.toCollection().primaryKeys());
  return (await knownMarks())
    .filter((m) => !people.has(m.id))
    .flatMap((m) => m.faces.slice(0, 5).map((f) => f.fileId));
}

/** May faces be looked for in this file? */
export const mayHaveFaces = (f: FileEntry): boolean => f.kind === "photo" && !f.vault && !f.trashedAt;

/** The photos not looked at yet with this model: those named on another device first, then the newest. */
export async function photosToLookAt(): Promise<string[]> {
  const db = libraryDb();
  const seen = new Set<string>();
  for (const s of await db.faceScans.toArray()) if (s.version === FACE_MODEL_VERSION) seen.add(s.fileId);
  const found: { id: string; date: number }[] = [];
  await eachRow(db.files, (f) => {
    if (mayHaveFaces(f) && !seen.has(f.id)) found.push({ id: f.id, date: f.date });
  });
  const named = new Set(await photosToNameFirst());
  found.sort((a, b) => Number(named.has(b.id)) - Number(named.has(a.id)) || b.date - a.date);
  return found.map((f) => f.id);
}

/** Names given before names were shared: one backup takes them to the other devices. */
export async function shareNamesOnce(): Promise<void> {
  if (await getMeta<boolean>(META.peopleShared)) return;
  if ((await libraryDb().people.filter(touched).count()) > 0) await markDirty();
  await setMeta(META.peopleShared, true);
}

/** Puts the faces of one photo with people (changing `people` in place: new people, averages). */
function assign<F extends { id: string; box: [number, number, number, number]; embedding: Float32Array }>(
  fileId: string,
  faces: readonly F[],
  people: PersonEntry[],
  now: number,
  already: Iterable<string> = [],
): { personId: string; face: F }[] {
  const taken = new Set(already);
  const out: { personId: string; face: F }[] = [];
  for (const face of [...faces].sort((a, b) => b.box[2] - a.box[2])) {
    const not = people.filter((p) => takenOut(p, fileId, face.box)).map((p) => p.id);
    const match = closest(face.embedding, people, thresholdFor(face.box[2]), new Set([...taken, ...not]));
    let person = match?.person;
    if (person) {
      addFace(person, face);
    } else {
      person = {
        id: newId(),
        name: null,
        centroid: Float32Array.from(face.embedding),
        faces: 1,
        coverFaceId: face.id,
        hidden: false,
        createdAt: now,
      };
      people.push(person);
    }
    taken.add(person.id);
    out.push({ personId: person.id, face });
  }
  return out;
}

/** Bumped when the grouping rules change: faces already found are grouped again once. */
export const GROUPING_VERSION = 2;

/**
 * Groups every face again with today's rules, keeping named and hidden people by the face
 * they were named by (their cover face). Other groups are made anew.
 */
export async function regroupFaces(): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people], async () => {
    const [faces, old] = await Promise.all([db.faces.toArray(), db.people.toArray()]);
    const byId = new Map(faces.map((f) => [f.id, f]));
    const now = Date.now();
    const people: PersonEntry[] = [];
    for (const p of old) {
      const cover = byId.get(p.coverFaceId);
      if (!cover || (!p.name && !p.hidden)) continue;
      people.push({ ...p, centroid: Float32Array.from(cover.embedding), faces: 0 });
    }
    // A kept person's cover face stays theirs; everything else is placed again.
    const covers = new Map(people.map((p) => [p.coverFaceId, p]));
    const byPhoto = new Map<string, FaceEntry[]>();
    for (const f of faces) {
      const owner = covers.get(f.id);
      if (owner) {
        owner.faces += 1;
        f.personId = owner.id;
        continue;
      }
      byPhoto.set(f.fileId, [...(byPhoto.get(f.fileId) ?? []), f]);
    }
    // Photos with the biggest faces first: clear faces set each person's look before small ones.
    const photos = [...byPhoto.values()].sort(
      (a, b) => Math.max(...b.map((f) => f.box[2])) - Math.max(...a.map((f) => f.box[2])),
    );
    for (const list of photos) {
      const fileId = list[0]?.fileId;
      // Someone kept by their cover face in this photo is not in it a second time.
      if (!fileId) continue;
      const kept = faces.filter((f) => f.fileId === fileId && covers.has(f.id)).map((f) => f.personId);
      for (const { personId, face } of assign(fileId, list, people, now, kept)) face.personId = personId;
    }
    await db.people.clear();
    await db.people.bulkPut(people);
    await db.faces.bulkPut(faces);
    for (const p of people) await recount(p.id);
  });
}

/**
 * Faces (and what else was worked out about a photo here) of files that left
 * the library: deleted for good, or moved into the vault, where nothing about
 * a file may stay readable.
 */
export async function forgetGonePhotos(): Promise<void> {
  const db = libraryDb();
  const files = new Set(await db.files.toCollection().primaryKeys());
  const scans = (await db.faceScans.toCollection().primaryKeys()).filter((id) => !files.has(id));
  const looks = (await db.looks.toCollection().primaryKeys()).filter((id) => !files.has(id));
  if (looks.length) await db.looks.bulkDelete(looks);
  if (!scans.length) return;
  await db.transaction("rw", [db.faces, db.people, db.faceScans], async () => {
    await removeFaces(await db.faces.where("fileId").anyOf(scans).toArray());
    await db.faceScans.bulkDelete(scans);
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
  const clear = faces.filter((f) => f.box[2] >= CLEAR_WIDTH);
  let mean: Float32Array<ArrayBuffer> = new Float32Array(faces[0]?.embedding.length ?? 0);
  (clear.length ? clear : faces).forEach((f, i) => {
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
  await libraryDb().people.update(personId, { name: name.trim() || null, updatedAt: Date.now() });
  await markDirty();
}

export async function setPersonHidden(personId: string, hidden: boolean): Promise<void> {
  await libraryDb().people.update(personId, { hidden, updatedAt: Date.now() });
  await markDirty();
}

/** What a merge changed, to undo it. */
export interface MergeUndo {
  into: PersonEntry;
  from: PersonEntry;
  faceIds: string[];
}

/** "Same person": moves every face of `from` into `into`. Returns what's needed to undo it. */
export async function mergePeople(into: string, from: string): Promise<MergeUndo | null> {
  if (into === from) return null;
  const db = libraryDb();
  const undo = await db.transaction("rw", [db.faces, db.people, db.meta], async () => {
    const [a, b] = await Promise.all([db.people.get(into), db.people.get(from)]);
    if (!a || !b) return null;
    const both = await db.faces.where("personId").anyOf(into, from).toArray();
    const moved = both.filter((f) => f.personId === from).map((f) => f.id);
    // Put together by hand: their faces belong here now, also ones taken out before.
    const not = [...(a.not ?? []), ...(b.not ?? [])].filter(
      (m) => !both.some((f) => f.fileId === m.fileId && sameFace(f.box, m.box) > 0),
    );
    await db.faces.where("personId").equals(from).modify({ personId: into });
    const now = Date.now();
    await db.people.update(into, {
      updatedAt: now,
      not: not.length ? not : undefined,
      centroid: mergeMeans(a.centroid, a.faces, b.centroid, b.faces),
      faces: a.faces + b.faces,
      name: a.name ?? b.name,
      hidden: a.hidden && b.hidden,
    });
    await db.people.delete(from);
    if (touched(b)) await rememberMerged(from, into, now);
    return { into: a, from: b, faceIds: moved };
  });
  await markDirty();
  return undo;
}

/** Takes a merge back: both people as they were. */
export async function undoMerge(undo: MergeUndo): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people], async () => {
    // Newer than the merge, so other devices take it back too.
    const now = Date.now() + 1;
    await db.people.bulkPut([undo.into, undo.from].map((p) => (touched(p) ? { ...p, updatedAt: now } : p)));
    await db.faces.where("id").anyOf(undo.faceIds).modify({ personId: undo.from.id });
    await recount(undo.into.id);
    await recount(undo.from.id);
  });
  await markDirty();
}

/** Faces taken out of a named or hidden person by hand: remembered, and passed on to other devices. */
async function rememberTakenOut(personId: string, faces: readonly FaceEntry[]) {
  const person = await libraryDb().people.get(personId);
  if (!person || !touched(person)) return;
  const marks: FaceMark[] = faces.map((f) => ({ fileId: f.fileId, box: f.box }));
  await libraryDb().people.update(personId, {
    updatedAt: Date.now(),
    not: [...(person.not ?? []), ...marks].slice(-MAX_TAKEN_OUT),
  });
}

/** "Not this person" for one face: it becomes someone of its own. */
export async function removeFace(faceId: string): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people], async () => {
    const face = await db.faces.get(faceId);
    if (!face) return;
    const person = alone(face, Date.now());
    await db.people.add(person);
    await db.faces.update(face.id, { personId: person.id, fixed: true });
    await recount(face.personId);
    await rememberTakenOut(face.personId, [face]);
  });
  await markDirty();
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
      const person = alone(face, now);
      await db.people.add(person);
      await db.faces.update(face.id, { personId: person.id, fixed: true });
    }
    await recount(personId);
    await rememberTakenOut(personId, faces);
  });
  await markDirty();
}

/**
 * Removes every face and person on this device, also from its next backup; photos are
 * looked at again from the start. Other devices keep theirs.
 */
export async function forgetPeople(): Promise<void> {
  const db = libraryDb();
  await db.transaction("rw", [db.faces, db.people, db.faceScans, db.meta], async () => {
    await db.meta.bulkDelete([META.peopleMarks, META.peopleMarksNew]);
    await db.faces.clear();
    await db.people.clear();
    await db.faceScans.clear();
  });
  await markDirty();
}

export interface PersonSummary {
  person: PersonEntry;
  cover: FaceEntry | null;
  /** Photos of this person, newest first (only kept, non-vault files). */
  files: FileEntry[];
  /** Their faces in those photos, biggest first. */
  faces: FaceEntry[];
}

/** Faces narrower than this share of the photo are too small to show on their own. */
const CLEAR_FACE = 0.07;
/** At most this many people seen in one photo are shown. */
const SINGLES_SHOWN = 40;

interface Seen {
  people: PersonEntry[];
  byId: ReadonlyMap<string, FileEntry>;
  facesOf: ReadonlyMap<string, FaceEntry[]>;
}

/** Every person, their faces and the photos they are in. */
async function readPeople(): Promise<Seen> {
  const db = libraryDb();
  const [people, faces, photos] = await Promise.all([
    db.people.toArray(),
    db.faces.toArray(),
    rowsWith(db.files, "kind", ["photo"]),
  ]);
  const byId = new Map(photos.filter((f) => !f.trashedAt && !f.vault).map((f) => [f.id, f]));
  const facesOf = new Map<string, FaceEntry[]>();
  for (const face of faces) {
    if (!byId.has(face.fileId)) continue;
    const list = facesOf.get(face.personId);
    if (list) list.push(face);
    else facesOf.set(face.personId, [face]);
  }
  return { people, byId, facesOf };
}

export interface PeopleLists {
  /** Named, or in at least MIN_PHOTOS photos. Most photos first. */
  main: PersonSummary[];
  /** Seen in one photo only, with a clear face, biggest face first. */
  singles: PersonSummary[];
  hidden: PersonSummary[];
}

/** All the lists People shows, from one read. */
export async function peopleLists(): Promise<PeopleLists> {
  const seen = await readPeople();
  return { main: pick(seen), singles: pick(seen, { singles: true }), hidden: pick(seen, { hidden: true }) };
}

export async function listPeople(
  options: { hidden?: boolean; singles?: boolean } = {},
): Promise<PersonSummary[]> {
  return pick(await readPeople(), options);
}

function pick(
  { people, byId, facesOf }: Seen,
  options: { hidden?: boolean; singles?: boolean } = {},
): PersonSummary[] {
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
    out.push({ person, cover, files: list, faces: [...own].sort((a, b) => b.box[2] - a.box[2]) });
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
