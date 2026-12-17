"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { FileEntry } from "@/features/library";

export interface Selection {
  ids: ReadonlySet<string>;
  entries: readonly FileEntry[];
  /** With `range` (shift), everything between the last one chosen and this one. */
  toggle: (id: string, range?: boolean) => void;
  /** A whole group (a month): all of it, or none when all of it was chosen. */
  toggleGroup: (ids: readonly string[]) => void;
  clear: () => void;
  selectAll: () => void;
}

const NONE: ReadonlySet<string> = new Set();

/** Which files are chosen. Files that leave the list (deleted, filtered out) leave the selection too. */
export function useSelection(all: readonly FileEntry[]): Selection {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const [last, setLast] = useState<string | null>(null);
  const entries = chosen.size ? all.filter((f) => chosen.has(f.id)) : [];
  const ids = entries.length === chosen.size ? chosen : new Set(entries.map((f) => f.id));
  return {
    ids,
    entries,
    toggle: (id, range = false) => {
      const next = new Set(ids);
      const from = range && last ? all.findIndex((f) => f.id === last) : -1;
      const to = from === -1 ? -1 : all.findIndex((f) => f.id === id);
      if (from !== -1 && to !== -1) {
        for (const f of all.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(f.id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      setLast(id);
      setChosen(next);
    },
    toggleGroup: (group) => {
      const next = new Set(ids);
      const whole = group.every((id) => next.has(id));
      for (const id of group) {
        if (whole) next.delete(id);
        else next.add(id);
      }
      setChosen(next);
    },
    clear: () => setChosen(NONE),
    selectAll: () => setChosen(new Set(all.map((f) => f.id))),
  };
}

/** Ctrl A, Delete and Esc, while no dialog, menu or text field has the keyboard. */
export function useSelectionKeys(selection: Selection, onDelete: (entries: readonly FileEntry[]) => void) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el?.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]")) return;
    if (document.querySelector("[role=dialog]")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      selection.selectAll();
    } else if (selection.ids.size === 0) return;
    else if (e.key === "Escape") selection.clear();
    else if (e.key === "Delete") onDelete(selection.entries);
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
}
