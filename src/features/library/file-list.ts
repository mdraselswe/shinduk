"use client";

import Dexie from "dexie";
import { useSyncExternalStore } from "react";
import { hasLibraryDb, libraryDb, type LibraryDb } from "./db";
import type { FileEntry } from "./types";

/**
 * The whole library in memory, once for all screens (ADR 0008). It is read as
 * a whole only the first time: after a write, in this tab or another, only the
 * files that changed are read again. In a library of 20,000 files that is the
 * difference between a few milliseconds and most of a second per upload.
 */

export interface FileListState {
  /** Every file, also those in the trash and the vault. A new array after each change. */
  files: readonly FileEntry[];
  loading: boolean;
}

/** Changes are taken in together, at most this often. */
const PACE_MS = 800;
/** More changed files than this: reading everything is quicker. */
const MAX_ONE_BY_ONE = 500;
/** Kept this long after the last screen that shows it closed. */
const KEEP_MS = 60_000;
/** A page hidden for longer may have missed what other tabs did. */
const LONG_AWAY_MS = 10 * 60_000;

/** Dexie's set of changed keys: a tree of ranges (from another tab it comes as plain data). */
interface KeyRanges {
  from?: unknown;
  to?: unknown;
  l?: KeyRanges | null;
  r?: KeyRanges | null;
}

/** The single keys in a change set, or null when it holds a real range ("anything between"). Pure, for tests. */
export function keysIn(set: KeyRanges | null | undefined): string[] | null {
  const out: string[] = [];
  const waiting: (KeyRanges | null | undefined)[] = [set];
  while (waiting.length) {
    const node = waiting.pop();
    if (!node || node.from === undefined) continue;
    if (typeof node.from !== "string" || node.from !== node.to) return null;
    out.push(node.from);
    waiting.push(node.l, node.r);
  }
  return out;
}

const NOTHING: FileListState = { files: [], loading: true };

class LibraryFiles {
  private state = NOTHING;
  private db: LibraryDb | null = null;
  private rows = new Map<string, FileEntry>();
  private listeners = new Set<() => void>();
  /** Ids to read again; null: everything. */
  private changed: Set<string> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closing: ReturnType<typeof setTimeout> | undefined;
  private lastRead = 0;
  private hiddenAt = 0;
  private reading = false;

  getState = (): FileListState => {
    // Another account's library: nothing of the last one is shown.
    if (this.db && (!hasLibraryDb() || libraryDb() !== this.db)) return NOTHING;
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    clearTimeout(this.closing);
    this.open();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.closing = setTimeout(this.close, KEEP_MS);
    };
  };

  private open() {
    if (!hasLibraryDb()) return;
    if (this.db === libraryDb()) return;
    this.close();
    this.db = libraryDb();
    Dexie.on("storagemutated", this.onChange);
    document.addEventListener("visibilitychange", this.onVisible);
    void this.read();
  }

  close = () => {
    clearTimeout(this.timer);
    clearTimeout(this.closing);
    this.timer = undefined;
    if (this.db) {
      Dexie.on("storagemutated").unsubscribe(this.onChange);
      document.removeEventListener("visibilitychange", this.onVisible);
    }
    this.db = null;
    this.rows = new Map();
    this.changed = null;
    this.state = NOTHING;
  };

  private onChange = (parts: Record<string, unknown>) => {
    const name = `idb://${this.db?.name ?? ""}/files/`;
    const sets = [parts[name], parts[`${name}:dels`]].filter((s) => s !== undefined) as KeyRanges[];
    if (!sets.length) return;
    for (const set of sets) {
      const keys = this.changed && keysIn(set);
      if (!keys || (this.changed?.size ?? 0) + keys.length > MAX_ONE_BY_ONE) this.changed = null;
      else for (const key of keys) this.changed?.add(key);
    }
    this.schedule();
  };

  private onVisible = () => {
    if (document.visibilityState === "hidden") {
      this.hiddenAt = Date.now();
      return;
    }
    if (this.hiddenAt && Date.now() - this.hiddenAt > LONG_AWAY_MS) this.changed = null;
    if (this.changed === null || this.changed.size) this.schedule();
  };

  private schedule() {
    // Nobody sees a hidden page: read once when it is back.
    if (this.timer || this.reading || document.visibilityState === "hidden") return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.read();
      },
      Math.max(0, this.lastRead + PACE_MS - Date.now()),
    );
  }

  private async read() {
    const { db, changed } = this;
    if (!db || this.reading) return;
    this.reading = true;
    this.changed = new Set();
    try {
      if (changed === null) {
        const all = await db.files.toArray();
        if (this.db !== db) return;
        this.rows = new Map(all.map((f) => [f.id, f]));
      } else {
        const ids = [...changed];
        const found = await db.files.bulkGet(ids);
        if (this.db !== db) return;
        ids.forEach((id, i) => {
          const file = found[i];
          if (file) this.rows.set(id, file);
          else this.rows.delete(id);
        });
      }
      this.state = { files: [...this.rows.values()], loading: false };
      for (const listener of this.listeners) listener();
    } catch (error) {
      console.warn("The library could not be read:", error);
      if (this.db !== db) return;
      // Everything again with the next change; what is on screen stays.
      this.changed = null;
      this.state = { ...this.state, loading: false };
      for (const listener of this.listeners) listener();
    } finally {
      this.reading = false;
      this.lastRead = Date.now();
      // The account changed, or more was written, while this was read.
      if (this.db !== db) void this.read();
      else if (this.changed?.size) this.schedule();
    }
  }
}

const list = new LibraryFiles();

/** Every file of the library, kept up to date. */
export const useFileList = (): FileListState =>
  useSyncExternalStore(list.subscribe, list.getState, () => NOTHING);

/** For tests: the same list without React. */
export const fileListForTests = list;
