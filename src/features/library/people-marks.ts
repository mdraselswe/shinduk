import { readStorage } from "@/lib/storage";
import { getMeta, libraryDb, META, setMeta } from "./db";
import type { FaceMark, PeopleMarks, PersonMark } from "./types";

/**
 * People's names across devices (ADR 0009). Only what a person decided by hand
 * goes in the index backup: the name, whether they are hidden, and where their
 * face is in some photos. Descriptors (what a face looks like) never leave the
 * device: each device finds the faces itself and puts these names on them.
 */

/** localStorage key of the People switch. */
export const PEOPLE_PREF = "shinduk.people";
/** At most this many faces are listed for each person, the clearest first. */
export const MARKED_FACES = 60;
const MAX_MERGED = 2000;

/** While People is off, nothing about people is put in a backup. */
export function sharesPeople(): boolean {
  return readStorage<string>(PEOPLE_PREF, "on") !== "off";
}

type Box = FaceMark["box"];

/** Is it the same face? Devices find nearly the same box in the same photo. */
export function sameFace(a: Box, b: Box): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const both = w * h;
  const overlap = both / (a[2] * a[3] + b[2] * b[3] - both);
  return overlap >= 0.4 ? overlap : 0;
}

/** Two devices' people: the newer change of each wins; someone put together with another stays gone. */
export function mergePeopleMarks(
  mine: PeopleMarks,
  theirs: PeopleMarks,
): { marks: PeopleMarks; changed: number } {
  let changed = 0;
  const merged = new Map((mine.merged ?? []).map((m) => [m.id, m]));
  for (const m of theirs.merged ?? []) {
    if ((merged.get(m.id)?.at ?? 0) >= m.at) continue;
    merged.set(m.id, m);
    changed += 1;
  }
  const people = new Map(mine.people.map((p) => [p.id, p]));
  const isGone = (p: PersonMark) => (merged.get(p.id)?.at ?? 0) >= p.updatedAt;
  for (const p of theirs.people) {
    if (isGone(p) || (people.get(p.id)?.updatedAt ?? 0) >= p.updatedAt) continue;
    people.set(p.id, p);
    changed += 1;
  }
  const gone = [...merged.values()].sort((a, b) => a.at - b.at).slice(-MAX_MERGED);
  return {
    marks: {
      people: [...people.values()].filter((p) => !isGone(p)),
      ...(gone.length ? { merged: gone } : {}),
    },
    changed,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Everyone named or hidden: on this device, plus those known from others but not found here yet. */
export async function readPeopleMarks(): Promise<PeopleMarks> {
  const db = libraryDb();
  const known = (await getMeta<PeopleMarks>(META.peopleMarks)) ?? { people: [] };
  const touched = await db.people
    .filter((p) => Boolean(p.name) || p.hidden || Boolean(p.updatedAt))
    .toArray();
  const here: PersonMark[] = [];
  for (const p of touched) {
    const faces = await db.faces.where("personId").equals(p.id).toArray();
    const clear = (f: (typeof faces)[number]) => (f.id === p.coverFaceId ? 2 : f.score * f.box[2]);
    here.push({
      id: p.id,
      name: p.name,
      hidden: Boolean(p.hidden),
      updatedAt: p.updatedAt ?? p.createdAt,
      faces: faces
        .sort((a, b) => clear(b) - clear(a))
        .slice(0, MARKED_FACES)
        .map((f) => ({
          fileId: f.fileId,
          box: [round(f.box[0]), round(f.box[1]), round(f.box[2]), round(f.box[3])],
        })),
      ...(p.not?.length ? { not: p.not } : {}),
    });
  }
  return mergePeopleMarks({ people: here, ...(known.merged ? { merged: known.merged } : {}) }, known).marks;
}

/** Keeps what another device's backup says about people. Returns how much of it is new here. */
export async function savePeopleMarks(incoming: PeopleMarks | undefined): Promise<number> {
  if (!incoming) return 0;
  const { marks, changed } = mergePeopleMarks(await readPeopleMarks(), incoming);
  if (!changed) return 0;
  await setMeta(META.peopleMarks, marks);
  await setMeta(META.peopleMarksNew, true);
  return changed;
}

/** Remembers that someone was put together with another person, for the other devices. */
export async function rememberMerged(id: string, into: string, at: number): Promise<void> {
  const known = (await getMeta<PeopleMarks>(META.peopleMarks)) ?? { people: [] };
  await setMeta(META.peopleMarks, mergePeopleMarks(known, { people: [], merged: [{ id, into, at }] }).marks);
}
