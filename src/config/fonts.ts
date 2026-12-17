import { Anek_Bangla, Inter } from "next/font/google";

/**
 * ✏️ Fonts. next/font needs literal options, so fonts live in code.
 *
 * Shinduk: Inter for everything in Latin script. Its optical size axis draws
 * headings tighter than text, so one file covers both. Anek Bangla has the same
 * open, even shapes for Bangla; it is variable too (one file, every weight) and
 * its unicode-range means a page without Bangla never downloads it. Code and
 * keys use the device's own monospace font (globals.css).
 */
const sans = Inter({ subsets: ["latin"], variable: "--font-latin", display: "swap", axes: ["opsz"] });
const bengali = Anek_Bangla({
  subsets: ["bengali"],
  variable: "--font-bengali",
  display: "swap",
  preload: false,
});

export const fontVariables = `${sans.variable} ${bengali.variable}`;
