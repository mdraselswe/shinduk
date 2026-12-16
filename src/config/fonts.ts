import { Fraunces, Hind_Siliguri, Inter_Tight, JetBrains_Mono } from "next/font/google";

/**
 * ✏️ Fonts. next/font needs literal options, so fonts live in code.
 *
 * Shinduk: Inter Tight for the interface (precise, compact), Fraunces for
 * display headings (a soft optical serif, the "heirloom chest" voice), and
 * Hind Siliguri for Bangla (globals.css puts it in each stack; its
 * unicode-range means a page without Bangla never downloads it).
 */
const sans = Inter_Tight({ subsets: ["latin"], variable: "--font-latin", display: "swap" });
const heading = Fraunces({
  subsets: ["latin"],
  variable: "--font-latin-heading",
  display: "swap",
  axes: ["SOFT", "opsz"],
});
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-latin-mono", display: "swap" });
const bengali = Hind_Siliguri({
  subsets: ["bengali"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-bengali",
  display: "swap",
  preload: true,
});

export const fontVariables = `${sans.variable} ${heading.variable} ${mono.variable} ${bengali.variable}`;
