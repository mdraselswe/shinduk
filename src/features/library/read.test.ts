// @vitest-environment node
import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { libraryDb } from "./db";
import { eachRow, rowsWith } from "./read";
import type { Source } from "./types";

const source = (id: string, kind: Source["kind"]): Source => ({
  id,
  kind,
  label: id,
  topicId: null,
  createdAt: 0,
  lastScanAt: null,
  autoSync: false,
  excludes: [],
});

it("visits every row once, also across chunks", async () => {
  const { sources } = libraryDb(901);
  const ids = ["a", "b", "c", "d", "e"];
  await sources.bulkPut(ids.map((id) => source(id, "folder")));
  for (const chunk of [1, 2, 5, 10]) {
    const seen: string[] = [];
    await eachRow(sources, (s) => seen.push(s.id), chunk);
    expect(seen).toEqual(ids);
  }
});

it("reads the rows of several index values", async () => {
  const { sources } = libraryDb(902);
  await sources.bulkPut([source("a", "folder"), source("b", "vault"), source("c", "device")]);
  expect((await rowsWith(sources, "kind", ["device", "folder"])).map((s) => s.id)).toEqual(["c", "a"]);
});
