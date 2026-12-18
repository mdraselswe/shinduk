// @vitest-environment node
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { libraryDb, type FileEntry } from "@/features/library";
import type { FoundFace } from "./faces.worker";
import {
  forgetPeople,
  listPeople,
  mergePeople,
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
