import type { DesignConfig } from "@/config";

export interface Direction {
  id: string;
  name: string;
  /** Mood in a sentence: what it feels like and why it fits. */
  summary: string;
  /** 2–3 reference sites or apps this direction learned from (inspiration, never copied). */
  references: string[];
  /** The knob values; the chosen one is copied into src/config/design.ts. */
  design: DesignConfig;
  /** Colours to try with it (site.theme.primary). Fonts go in src/config/fonts.ts. */
  primary: { light: string; dark: string };
  /** What only this product would have: illustration, mascot, one or two signature interactions. */
  signature: string[];
}

/**
 * Shinduk's three directions (STARTER-KIT Prompt 1, docs/05-design-direction.md).
 * Chosen: "a" (Brass & Teak), copied into src/config/design.ts.
 */
export const DIRECTIONS: Direction[] = [
  {
    id: "a",
    name: "A · Brass & Teak (chosen)",
    summary:
      "An heirloom chest: warm paper, deep teak-teal, brass details, soft shadows and a faint grain. Calm and safe for family photos.",
    references: [
      "Apple Photos (timeline, scrubber)",
      "Things 3 (calm, small delights)",
      "Proton Drive (privacy cues)",
    ],
    design: {
      radius: "0.875rem",
      controlShape: "rounded",
      border: "hairline",
      elevation: "soft",
      density: "comfortable",
      motion: "smooth",
      texture: "grain",
      neutral: { hue: 85, chroma: 0.012 },
    },
    primary: { light: "oklch(0.5 0.085 196)", dark: "oklch(0.8 0.1 186)" },
    signature: [
      "The chest lid lifts and files drop in when an upload finishes",
      "Brass timeline scrubber in Photos",
      "Floating upload dock with live progress rings",
    ],
  },
  {
    id: "b",
    name: "B · Night Vault",
    summary: "Dark-first glass panels and an electric mint accent; precise, technical, keyboard-first.",
    references: ["linear.app", "raycast.com", "1Password"],
    design: {
      radius: "0.625rem",
      controlShape: "rounded",
      border: "hairline",
      elevation: "glow",
      density: "compact",
      motion: "crisp",
      texture: "grid",
      neutral: { hue: 220, chroma: 0.016 },
    },
    primary: { light: "oklch(0.55 0.13 165)", dark: "oklch(0.82 0.15 165)" },
    signature: ["Orbit rings for progress", "Command palette everywhere"],
  },
  {
    id: "c",
    name: "C · Paper Archive",
    summary:
      "Light editorial archive: index-card tabs, typewriter labels, cards that fan out when a folder opens.",
    references: ["are.na", "Notion", "Craft Docs"],
    design: {
      radius: "0.375rem",
      controlShape: "rounded",
      border: "bold",
      elevation: "offset",
      density: "airy",
      motion: "smooth",
      texture: "dots",
      neutral: { hue: 70, chroma: 0.01 },
    },
    primary: { light: "oklch(0.52 0.16 30)", dark: "oklch(0.74 0.13 30)" },
    signature: ["Folder cards fan out on open", "Typewriter-style labels"],
  },
];
