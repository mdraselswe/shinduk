"use client";

import { useState } from "react";
import { readStorage, writeStorage } from "@/lib/storage";
import { LIST_SORT_KEYS, type Sort } from "./sort";

const isSort = (value: unknown): value is Sort =>
  typeof value === "object" &&
  value !== null &&
  "key" in value &&
  "reverse" in value &&
  typeof value.reverse === "boolean" &&
  LIST_SORT_KEYS.some((k) => k === value.key);

/** How a screen's list is sorted, remembered on this device. */
export function useSort(screen: "files" | "trash" | "vault", first: Sort): [Sort, (sort: Sort) => void] {
  const key = `shinduk.sort.${screen}`;
  const [sort, setSort] = useState<Sort>(() => {
    const kept = readStorage<unknown>(key, null);
    return isSort(kept) ? kept : first;
  });
  return [
    sort,
    (next) => {
      setSort(next);
      writeStorage(key, next);
    },
  ];
}
