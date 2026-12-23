"use client";

import { createContext } from "react";

/** False while the Photos screen still reads the whole library: heavy extras (the People row) wait for it. */
export const LibraryReady = createContext(true);
