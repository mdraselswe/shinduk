import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  cleanStatus,
  isOurs,
  mayBackUp,
  opensOutside,
  shouldRefresh,
  standingPermission,
} from "../src/policy.mjs";
import { STRINGS, text } from "../src/strings.mjs";

test("only the Shinduk site is trusted", () => {
  assert.equal(isOurs("https://shinduk.shojashapta.com/app/"), true);
  assert.equal(isOurs("https://shinduk.shojashapta.com.evil.test/app/"), false);
  assert.equal(isOurs("http://shinduk.shojashapta.com/"), false);
  assert.equal(isOurs("file:///C:/x.html"), false);
  assert.equal(isOurs(""), false);
});

test("links to programs on the computer never open", () => {
  assert.equal(opensOutside("https://example.com"), true);
  assert.equal(opensOutside("tg://resolve?domain=x"), true);
  assert.equal(opensOutside("file:///C:/Windows/System32/calc.exe"), false);
  assert.equal(opensOutside("ms-settings:"), false);
});

test("reading chosen folders lasts, changing them is asked about, the rest is refused", () => {
  assert.equal(standingPermission("fileSystem", { fileAccessType: "readable" }), true);
  assert.equal(standingPermission("fileSystem", { fileAccessType: "writable" }), false);
  assert.equal(standingPermission("fileSystem"), false);
  const write = (filePath, until) =>
    standingPermission("fileSystem", { fileAccessType: "writable", filePath }, [
      { folder: "Music", until: Infinity },
      { folder: "Photos", until },
    ]);
  const soon = Date.now() + 60_000;
  assert.equal(write("D:\\Photos\\2024\\a.jpg", soon), true);
  assert.equal(write("/home/n/Photos", soon), true);
  assert.equal(write("D:\\PhotosOld\\a.jpg", soon), false);
  assert.equal(write("D:\\Photos", Date.now() - 1), false);
  const save = (isDirectory, fresh) =>
    standingPermission(
      "fileSystem",
      { fileAccessType: "writable", filePath: "D:\\a", isDirectory },
      [],
      () => fresh,
    );
  assert.equal(save(false, true), true);
  assert.equal(save(false, false), false);
  assert.equal(save(true, true), false);
  assert.equal(standingPermission("notifications"), true);
  for (const p of ["media", "geolocation", "usb", "openExternal", "unknown"])
    assert.equal(standingPermission(p), false);
});

test("whole Documents or a second drive may be backed up; system and key folders may not", () => {
  const rules = { own: ["C:\\Users\\Nadia\\Documents", ""], systemRoot: "C:\\Users\\Nadia" };
  const may = (p) => mayBackUp(p, rules, path.win32);
  assert.equal(may("c:\\users\\nadia\\documents"), true);
  assert.equal(may("D:\\"), true);
  assert.equal(may("C:\\"), false);
  assert.equal(may("C:\\Users\\Nadia"), false);
  assert.equal(may("C:\\Windows"), false);
  assert.equal(may("C:\\Users\\Nadia\\AppData\\Roaming"), false);
  assert.equal(may("C:\\Users\\Nadia\\.ssh"), false);
  const linux = { own: ["/home/n/Documents"], systemRoot: "/home/n" };
  for (const p of ["/", "/home/n", "/home/n/.ssh"]) assert.equal(mayBackUp(p, linux, path.posix), false);
  assert.equal(mayBackUp("/home/n/Documents", linux, path.posix), true);
});

test("the page is loaded again only when nobody looks and nothing is going up", () => {
  const base = { loadedAt: 0, now: 13 * 3_600_000, visible: false, busy: false };
  assert.equal(shouldRefresh(base), true);
  assert.equal(shouldRefresh({ ...base, visible: true }), false);
  assert.equal(shouldRefresh({ ...base, busy: true }), false);
  assert.equal(shouldRefresh({ ...base, now: 3_600_000 }), false);
});

test("a strange status from the page does no harm", () => {
  assert.deepEqual(cleanStatus(null), { lang: "en", uploading: false, text: "" });
  assert.deepEqual(cleanStatus({ lang: "xx", uploading: "yes", text: 5 }), {
    lang: "en",
    uploading: false,
    text: "",
  });
  assert.equal(cleanStatus({ text: "a".repeat(500) }).text.length, 120);
});

test("both languages have every text", () => {
  assert.deepEqual(Object.keys(STRINGS.bn), Object.keys(STRINGS.en));
  assert.equal(text("en", "update", { version: "1.2" }), "Restart to update to 1.2");
});
