// @vitest-environment node
import "fake-indexeddb/auto";
import Dexie from "dexie";
import { expect, it } from "vitest";
import { libraryDb } from "./db";

it("keeps everything when a library from before the fast lookups is opened", async () => {
  const old = new Dexie("shinduk-library-950");
  old.version(4).stores({
    files:
      "id, sourceId, [sourceId+path], [sourceId+originPath], hash, quick, kind, date, size, uploadedAt, trashedAt, favorite, vault",
    queue: "id, state, sourceId, [sourceId+path], createdAt",
  });
  await old.table("files").bulkAdd([
    { id: "f1", sourceId: "phone", path: "a/IMG_1.JPG", name: "IMG_1.JPG", trashedAt: null },
    { id: "f2", sourceId: "phone", path: "a/IMG_2.JPG", name: "IMG_2.JPG", trashedAt: 5 },
  ]);
  await old.table("queue").add({
    id: "q1",
    sourceId: "phone",
    path: "a/IMG_3.JPG",
    state: "queued",
    error: "permission",
    createdAt: 1,
    updatedAt: 2,
  });
  old.close();

  const db = libraryDb(950);
  expect(await db.files.count()).toBe(2);
  expect((await db.files.where("name").equalsIgnoreCase("img_1.jpg").toArray()).map((f) => f.id)).toEqual([
    "f1",
  ]);
  expect(await db.files.where("trashedAt").above(0).primaryKeys()).toEqual(["f2"]);
  expect(await db.queue.where("[sourceId+state]").equals(["phone", "queued"]).count()).toBe(1);
  expect(await db.queue.where("error").equals("permission").count()).toBe(1);
});
