// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  getMeta,
  libraryDb,
  mergeSnapshot,
  META,
  readPeopleMarks,
  setMeta,
  type FaceMark,
  type FileEntry,
  type IndexSnapshot,
  type PeopleMarks,
  type PersonMark,
} from "@/features/library";
import type { FoundFace } from "@/lib/faces/faces.worker";
import {
  applyPeopleMarks,
  forgetGonePhotos,
  forgetPeople,
  listPeople,
  mergePeople,
  photosToLookAt,
  photosToNameFirst,
  regroupFaces,
  removeFace,
  removeFromPerson,
  renamePerson,
  saveFaces,
  scanProgress,
  setPersonHidden,
  undoMerge,
} from "./people-store";

let user = 900;
function library() {
  user += 1;
  return libraryDb(user);
}

/** A made-up descriptor: one per person, with a little noise per photo. */
function descriptor(person: number, noise = 0): Float32Array {
  let s = person * 7919;
  const next = () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648 - 0.5;
  };
  return Float32Array.from({ length: 1024 }, (_, i) => next() * 0.8 + Math.cos(i * 7) * noise);
}

const face = (person: number, noise = 0, width = 0.3): FoundFace => ({
  box: [0.2, 0.2, width, width],
  score: 0.9,
  embedding: descriptor(person, noise),
});

function photo(id: string, patch: Partial<FileEntry> = {}): FileEntry {
  return {
    id,
    sourceId: "s",
    path: `${id}.jpg`,
    name: `${id}.jpg`,
    size: 10,
    mime: "image/jpeg",
    kind: "photo",
    modifiedAt: 1,
    takenAt: null,
    date: Number(id.replace(/\D/g, "")) || 1,
    hash: id,
    quick: id,
    parts: [{ chatId: 1, messageId: 1, size: 10 }],
    vault: false,
    uploadedAt: 1,
    trashedAt: null,
    favorite: false,
    ...patch,
  };
}

describe("people", () => {
  it("puts the same face in different photos together, and others apart", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2"), photo("p3"), photo("p4")]);
    await saveFaces("p1", [face(1), face(2)]);
    await saveFaces("p2", [face(1, 0.001)]);
    await saveFaces("p3", [face(2, 0.001)]);
    await saveFaces("p4", [face(3)]);

    expect(await db.people.count()).toBe(3);
    const people = await listPeople();
    // Person 3 is in one photo only: not shown until named.
    expect(people.map((p) => p.files.map((f) => f.id).sort()).sort()).toEqual([
      ["p1", "p2"],
      ["p1", "p3"],
    ]);
    expect((await scanProgress()).done).toBe(4);
    expect((await scanProgress()).faces).toBe(5);
    // …but shows up among the people seen in one photo.
    expect((await listPeople({ singles: true })).map((p) => p.files.map((f) => f.id))).toEqual([["p4"]]);
  });

  it("lists the photos still to look at, the newest first", async () => {
    const db = library();
    await db.files.bulkPut([
      photo("p1"),
      photo("p2"),
      photo("p3"),
      photo("p4", { kind: "video" }),
      photo("p5", { vault: true }),
      photo("p6", { trashedAt: 5 }),
    ]);
    expect(await photosToLookAt()).toEqual(["p3", "p2", "p1"]);
    await saveFaces("p2", []);
    expect(await photosToLookAt()).toEqual(["p3", "p1"]);

    // Someone named on another device is in the oldest photo: that one goes first.
    const mark = {
      id: "x",
      name: "Rina",
      hidden: false,
      updatedAt: 1,
      faces: [{ fileId: "p1", box: [0, 0, 1, 1] }],
    };
    await setMeta(META.peopleMarks, { people: [mark] });
    expect(await photosToLookAt()).toEqual(["p1", "p3"]);
  });

  it("looking at a photo again replaces its faces instead of counting them twice", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1, 0.001)]);
    await saveFaces("p2", [face(1, 0.001)]);
    expect(await db.faces.count()).toBe(2);
    expect((await db.people.toArray())[0]?.faces).toBe(2);
  });

  it("names, hides, merges and takes photos out of a person", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2"), photo("p3"), photo("p4")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1, 0.001)]);
    await saveFaces("p3", [face(2)]);
    await saveFaces("p4", [face(2, 0.001)]);
    const [a, b] = await listPeople();
    if (!a || !b) throw new Error("two people expected");

    await renamePerson(a.person.id, "  Rina  ");
    expect((await db.people.get(a.person.id))?.name).toBe("Rina");

    await mergePeople(a.person.id, b.person.id);
    const merged = await listPeople();
    expect(merged).toHaveLength(1);
    expect(merged[0]?.files).toHaveLength(4);
    expect(merged[0]?.person.faces).toBe(4);

    await removeFromPerson(a.person.id, ["p3", "p4"]);
    expect((await listPeople())[0]?.files.map((f) => f.id).sort()).toEqual(["p1", "p2"]);

    await setPersonHidden(a.person.id, true);
    expect(await listPeople()).toHaveLength(0);
    expect(await listPeople({ hidden: true })).toHaveLength(1);
  });

  it("leaves out photos in the vault or the trash, and forgets everything on request", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2", { trashedAt: 5 }), photo("p3")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1, 0.001)]);
    expect(await listPeople()).toHaveLength(0);
    await saveFaces("p3", [face(1, 0.001)]);
    expect(await listPeople()).toHaveLength(1);

    await forgetPeople();
    expect(await db.faces.count()).toBe(0);
    expect(await db.people.count()).toBe(0);
    expect((await scanProgress()).done).toBe(0);
  });

  it("never puts two faces of one photo on the same person", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2")]);
    await saveFaces("p1", [face(1)]);
    // A group photo: two faces both a bit like person 1.
    await saveFaces("p2", [face(1, 0.001), face(1, 0.002)]);
    const faces = await db.faces.where("fileId").equals("p2").toArray();
    expect(new Set(faces.map((f) => f.personId)).size).toBe(2);
  });

  it("asks more likeness of small faces before they join someone", async () => {
    // About 0.77 alike: enough for a clear face, not for a small one.
    for (const [width, joins] of [
      [0.3, true],
      [0.05, false],
    ] as const) {
      const db = library();
      await db.files.bulkPut([photo("p1"), photo("p2")]);
      await saveFaces("p1", [face(1)]);
      await saveFaces("p2", [face(1, 0.3, width)]);
      const [p1, p2] = await Promise.all(
        ["p1", "p2"].map(async (id) => (await db.faces.where("fileId").equals(id).first())?.personId),
      );
      expect(p2 === p1).toBe(joins);
    }
  });

  it("takes back a wrong merge, and takes one face out of a person", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2"), photo("p3"), photo("p4")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1, 0.001)]);
    await saveFaces("p3", [face(2)]);
    await saveFaces("p4", [face(2, 0.001)]);
    const [a, b] = await listPeople();
    if (!a || !b) throw new Error("two people expected");
    await renamePerson(a.person.id, "Rasel");

    const undo = await mergePeople(a.person.id, b.person.id);
    expect(await listPeople()).toHaveLength(1);
    if (!undo) throw new Error("undo expected");
    await undoMerge(undo);
    const back = await listPeople();
    expect(back.map((p) => [p.person.name, p.files.length])).toEqual([
      ["Rasel", 2],
      [null, 2],
    ]);

    const wrong = back[0]?.faces[1];
    if (!wrong) throw new Error("face expected");
    await removeFace(wrong.id);
    expect((await listPeople())[0]?.files).toHaveLength(1);
  });

  it("groups faces again with the new rules, keeping named people", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2"), photo("p3")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1, 0.001)]);
    await saveFaces("p3", [face(2)]);
    const [rasel] = await listPeople();
    if (!rasel) throw new Error("person expected");
    await renamePerson(rasel.person.id, "Rasel");
    // An old, wrong grouping: person 2's face filed under Rasel.
    const stray = await db.faces.where("fileId").equals("p3").first();
    if (!stray) throw new Error("face expected");
    await db.faces.update(stray.id, { personId: rasel.person.id });

    await regroupFaces();
    const after = await db.people.get(rasel.person.id);
    expect(after?.name).toBe("Rasel");
    expect(after?.faces).toBe(2);
    expect((await db.faces.get(stray.id))?.personId).not.toBe(rasel.person.id);
  });
});

describe("names from another device", () => {
  const people = (marks: PeopleMarks): IndexSnapshot => ({
    format: "shinduk-index",
    version: 1,
    exportedAt: 1,
    libraryChatId: 1,
    sources: [],
    files: [],
    vault: null,
    people: marks,
  });
  /** A device with faces of person 1 in p1–p3 and person 2 in p4–p5. */
  async function device() {
    const db = library();
    await db.files.bulkPut(["p1", "p2", "p3", "p4", "p5"].map((id) => photo(id)));
    for (const id of ["p1", "p2", "p3"]) await saveFaces(id, [face(1)]);
    for (const id of ["p4", "p5"]) await saveFaces(id, [face(2)]);
    return db;
  }
  const who = async (fileId: string) => {
    const [found] = await libraryDb().faces.where("fileId").equals(fileId).toArray();
    return found ? ((await libraryDb().people.get(found.personId)) ?? null) : null;
  };
  const mark = (patch: Partial<PersonMark> = {}): PersonMark => ({
    id: "a-ira",
    name: "Ira",
    hidden: false,
    updatedAt: 1000,
    faces: [{ fileId: "p1", box: [0.21, 0.2, 0.3, 0.3] }],
    ...patch,
  });
  const receive = async (marks: PeopleMarks) => {
    await mergeSnapshot(people(marks));
    await applyPeopleMarks();
  };

  it("sends names and places, never descriptors", async () => {
    await device();
    await renamePerson((await who("p1"))?.id ?? "", "Ira");
    const marks = await readPeopleMarks();
    expect(marks.people).toHaveLength(1);
    expect(marks.people[0]).toMatchObject({ name: "Ira", hidden: false });
    expect(marks.people[0]?.faces.map((f) => f.fileId).sort()).toEqual(["p1", "p2", "p3"]);
    expect(JSON.stringify(marks)).not.toMatch(/embedding|centroid/);
    expect(await getMeta(META.dirtySince)).toBeTruthy();
  });

  it("names the whole group a named face is in, and nobody else", async () => {
    await device();
    await receive({ people: [mark()] });
    for (const id of ["p1", "p2", "p3"]) expect(await who(id)).toMatchObject({ id: "a-ira", name: "Ira" });
    expect((await who("p4"))?.name).toBeNull();
    expect(await who("p1")).toMatchObject({ faces: 3 });
  });

  it("names faces found after the names came, and looks at their photos first", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2")]);
    await receive({ people: [mark()] });
    expect(await photosToNameFirst()).toEqual(["p1"]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(1)]);
    expect(await who("p2")).toMatchObject({ id: "a-ira", name: "Ira" });
    expect(await photosToNameFirst()).toEqual([]);
  });

  it("takes the newer name, not the older one", async () => {
    await device();
    await receive({ people: [mark()] });
    await receive({ people: [mark({ name: "Ira R", updatedAt: 2000 })] });
    expect((await who("p1"))?.name).toBe("Ira R");
    await receive({ people: [mark({ name: "Old", updatedAt: 1500 })] });
    expect((await who("p1"))?.name).toBe("Ira R");
  });

  it("keeps a different name given here", async () => {
    await device();
    await renamePerson((await who("p1"))?.id ?? "", "Mum");
    await receive({ people: [mark()] });
    expect((await who("p1"))?.name).toBe("Mum");
  });

  it("makes one person of the same name given on both devices, with the same id on both", async () => {
    await device();
    await renamePerson((await who("p1"))?.id ?? "", "ira ");
    const here = (await who("p1"))?.id ?? "";
    const there = "zzz";
    await receive({ people: [mark({ id: there })] });
    expect((await who("p1"))?.id).toBe(here);
    const sent = await readPeopleMarks();
    expect(sent.people.map((p) => p.id)).toEqual([here]);

    // The other device gets that and moves to the same id.
    const db = await device();
    const own = await who("p1");
    if (!own) throw new Error("no person");
    await db.people.put({ ...own, id: there, name: "Ira", updatedAt: 1000 });
    await db.people.delete(own.id);
    await db.faces.where("personId").equals(own.id).modify({ personId: there });
    await receive(sent);
    expect((await who("p1"))?.id).toBe(here);
    expect((await readPeopleMarks()).people.map((p) => p.id)).toEqual([here]);
  });

  it("passes on that two people are the same", async () => {
    await device();
    const other = mark({ id: "b", name: "Ira 2", faces: [{ fileId: "p4", box: [0.2, 0.2, 0.3, 0.3] }] });
    await receive({ people: [mark(), other] });
    expect((await who("p4"))?.id).toBe("b");
    await receive({ people: [], merged: [{ id: "b", into: "a-ira", at: 3000 }] });
    expect((await who("p4"))?.id).toBe("a-ira");
    expect((await readPeopleMarks()).people.map((p) => p.id)).toEqual(["a-ira"]);
  });

  it("leaves a face alone that was taken out by hand here", async () => {
    const db = await device();
    await receive({ people: [mark()] });
    const [found] = await db.faces.where("fileId").equals("p1").toArray();
    await removeFace(found?.id ?? "");
    await receive({ people: [mark({ name: "Ira R", updatedAt: Date.now() + 5000 })] });
    expect((await who("p1"))?.name).toBeNull();
    expect((await who("p2"))?.name).toBe("Ira R");
  });

  it("takes a face out here that was taken out on another device, and keeps it out", async () => {
    const db = await device();
    await receive({ people: [mark()] });
    const not = [{ fileId: "p2", box: [0.2, 0.21, 0.3, 0.3] as FaceMark["box"] }];
    await receive({ people: [mark({ updatedAt: 2000, not })] });
    expect((await who("p2"))?.name).toBeNull();
    expect(await who("p1")).toMatchObject({ name: "Ira", faces: 2 });
    // Looked at again, it isn't put back, though it looks just like them.
    await saveFaces("p2", [face(1)]);
    expect((await who("p2"))?.name).toBeNull();
    // And this device passes it on.
    expect((await readPeopleMarks()).people[0]?.not).toEqual(not);
    expect(await db.faces.count()).toBe(5);
  });

  it("sends faces taken out by hand, until they are put back by hand", async () => {
    const db = await device();
    const ira = (await who("p1"))?.id ?? "";
    await renamePerson(ira, "Ira");
    await removeFromPerson(ira, ["p3"]);
    expect((await readPeopleMarks()).people[0]?.not?.map((m) => m.fileId)).toEqual(["p3"]);
    const [out] = await db.faces.where("fileId").equals("p3").toArray();
    await mergePeople(ira, out?.personId ?? "");
    expect((await readPeopleMarks()).people[0]?.not).toBeUndefined();
    expect((await who("p3"))?.id).toBe(ira);
  });

  it("asks for no backup when nothing is new, and drops names when faces are forgotten", async () => {
    await device();
    await receive({ people: [mark()] });
    await setMeta(META.dirtySince, null);
    await receive({ people: [mark()] });
    expect(await getMeta(META.dirtySince)).toBeNull();
    await forgetPeople();
    expect(await readPeopleMarks()).toEqual({ people: [] });
  });
});

describe("photos that left the library", () => {
  it("leave no face, and a person seen only there goes too", async () => {
    const db = library();
    await db.files.bulkPut([photo("p1"), photo("p2")]);
    await saveFaces("p1", [face(1)]);
    await saveFaces("p2", [face(2)]);
    await db.looks.bulkPut([
      { fileId: "p1", hash: "x", at: 1 },
      { fileId: "p2", hash: "y", at: 1 },
    ]);
    await db.files.delete("p1");
    await forgetGonePhotos();
    expect((await db.faces.toArray()).map((f) => f.fileId)).toEqual(["p2"]);
    expect(await db.faceScans.toCollection().primaryKeys()).toEqual(["p2"]);
    expect(await db.looks.toCollection().primaryKeys()).toEqual(["p2"]);
    expect(await db.people.count()).toBe(1);
  });
});
