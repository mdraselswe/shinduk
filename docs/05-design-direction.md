# Design direction — Shinduk

Feel: **calm, trustworthy, alive, premium.** A private vault that feels like an heirloom chest, not a server console.

References: Apple Photos (timeline, scrubber), Linear (precision, keyboard-first, quiet density), Things 3 (calm whitespace, delight in small motions), Arc (alive, playful transitions), Proton Drive (privacy-first trust cues).

## Three directions

### A. Brass & Teak (chosen)

- **Idea:** the sinduk — a teak chest with brass fittings. Warm, heritage, safe.
- **Colour:** deep teak-teal neutrals (ink `oklch(0.24 0.03 200)`), warm paper light mode (`oklch(0.985 0.008 85)`), brass accent (`oklch(0.74 0.12 80)`), primary teal (`oklch(0.52 0.09 195)`).
- **Type:** display — Fraunces (soft optical serif); UI — Inter Tight; Bangla — Hind Siliguri.
- **Shape:** 14 px radius cards, 10 px controls, hairline borders, soft layered shadows.
- **Signature:** (1) the chest lid: the logo's lid lifts and files "drop in" when an upload completes; (2) the timeline scrubber in Photos with year/month ticks that glow brass while dragging; (3) the upload dock: a floating pill that expands into a live queue with per-file progress rings.
- **Illustrations:** hairline line art — chest, keys, folded papers — for empty, error and 404 scenes.

### B. Night Vault

- Dark-first glass panels, electric mint accent, geometric sans (Space Grotesk). Signature: orbit rings for progress. Rejected: feels technical and cold for family photos.

### C. Paper Archive

- Light editorial look, archival index-card tabs, typewriter mono labels. Signature: cards fan out when a folder opens. Rejected: beautiful, but weak for a photo-heavy, dark-mode-heavy app.

## Motion rules

- Durations 120/200/320 ms; spring for dock and lid; transform/opacity only; reduced motion → fades only.
- View transitions: thumbnail → preview shared element; folder → folder slide.
