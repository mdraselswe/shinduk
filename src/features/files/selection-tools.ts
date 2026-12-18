"use client";

import { createContext, use } from "react";
import type { Action } from "@/components/ui/action-menu";
import type { FileEntry } from "@/features/library";

/**
 * Extra actions for the selection bar, given by another feature (Albums puts
 * "Add to album" here) without this feature importing it: the page wraps the
 * screen in that feature's provider.
 */
export type SelectionTools = (entries: readonly FileEntry[], clear: () => void) => Action[];

export const SelectionToolsContext = createContext<SelectionTools | null>(null);

export function useSelectionTools(): SelectionTools | null {
  return use(SelectionToolsContext);
}
