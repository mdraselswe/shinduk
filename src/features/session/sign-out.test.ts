import { beforeEach, expect, it, vi } from "vitest";
import { signOut, UnsavedChangesError } from "./session-store";

const calls: string[] = [];
let dirty: number | null = null;
let save = () => Promise.resolve();
let logOut = () => Promise.resolve();

vi.mock("@/features/library", () => ({
  META: { dirtySince: "dirtySince", appLock: "appLock" },
  getMeta: () => Promise.resolve(dirty),
  setMeta: () => Promise.resolve(),
  backupIndex: () => {
    calls.push("save");
    return save();
  },
  libraryDb: () => ({ meta: { delete: () => Promise.resolve() } }),
  closeLibraryDb: (o: { delete: boolean }) => {
    calls.push(o.delete ? "erase" : "close");
    return Promise.resolve();
  },
  openLibrary: () => Promise.resolve(null),
}));
vi.mock("@/infrastructure/telegram", () => ({
  SESSION_DATABASES: [],
  telegram: () => ({
    logOut: () => {
      calls.push("logOut");
      return logOut();
    },
  }),
}));
vi.mock("@/features/pwa", () => ({ clearOfflineCache: () => Promise.resolve() }));
vi.mock("@/features/invites", () => ({ clearOwnerKey: () => undefined }));

beforeEach(() => {
  calls.length = 0;
  dirty = null;
  save = () => Promise.resolve();
  logOut = () => Promise.resolve();
  vi.useRealTimers();
  vi.stubGlobal("location", { ...window.location, reload: () => calls.push("reload") });
});

it("saves the latest changes before erasing", async () => {
  dirty = 5;
  await signOut({ eraseLocal: true });
  expect(calls).toEqual(["save", "logOut", "erase", "reload"]);
});

it("erases nothing when they can't be saved, until told to", async () => {
  dirty = 5;
  save = () => Promise.reject(new Error("offline"));
  await expect(signOut({ eraseLocal: true })).rejects.toBeInstanceOf(UnsavedChangesError);
  expect(calls).toEqual(["save"]);
  await signOut({ eraseLocal: true, evenUnsaved: true });
  expect(calls).toEqual(["save", "logOut", "erase", "reload"]);
});

it("leaves the index alone without erasing, and ends when Telegram never answers", async () => {
  dirty = 5;
  vi.useFakeTimers();
  logOut = () => new Promise(() => undefined);
  const leaving = signOut({ eraseLocal: false });
  await vi.advanceTimersByTimeAsync(11_000);
  await leaving;
  expect(calls).toEqual(["logOut", "close", "reload"]);
});
