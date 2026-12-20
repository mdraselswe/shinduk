import { Anek_Bangla, Plus_Jakarta_Sans } from "next/font/google";

/**
 * ✏️ Fonts. next/font needs literal options, so fonts live in code.
 *
 * Shinduk: Plus Jakarta Sans for everything in Latin script: round and open,
 * friendly in a big extra-bold title and still clear at 12px. One variable file
 * covers every weight. Anek Bangla has the same open, even shapes for Bangla; it is variable too (one file, every weight) and
 * its unicode-range means a page without Bangla never downloads it. It is large (156 KB), so a first
 * visit on a slow line keeps the device's own Bangla font ("optional") instead of
 * changing fonts, and moving the page, seconds later; from then on it is there at once. Code and
 * keys use the device's own monospace font (globals.css).
 */
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-latin", display: "swap" });
const bengali = Anek_Bangla({
  subsets: ["bengali"],
  variable: "--font-bengali",
  display: "optional",
  preload: false,
});

export const fontVariables = `${sans.variable} ${bengali.variable}`;
