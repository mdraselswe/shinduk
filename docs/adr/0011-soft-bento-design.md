# 0011. The "Soft Bento" design

**Status:** accepted · **Date:** 2026-12-19

## Context

The owner found the app plain: one page colour, hairline boxes, small grey titles. Three directions were drawn and the owner chose the second, a light, soft layout of cards with one strong brand colour. The app must stay as quick as before on a mid-range phone with 20,000 photos.

## Decision

**The look is tokens first.** Surfaces, shadows, the brand gradient, pastel tones and type sizes are tokens in `globals.css`, and the knobs in `src/config/design.ts` change (no border, soft elevation, gently rounded controls, smooth motion). Screens use shared parts (`IconTile`, `ListGroup`, `Screen`, `EmptyState`), so a change of look stays in a few files.

**Depth without blur.** No `backdrop-filter` and no large `filter: blur()`. The page's lights are plain gradients that scroll away with the page. Bars over photos are solid. The month label in Photos is a small pill, so no full-width bar is painted over the grid.

**Only real numbers.** Home shows counts, sizes and activity that the library already holds. Nothing is invented to fill a card.

**Plus Jakarta Sans replaces Inter** for Latin text, hosted with the app. Anek Bangla stays.

**Behaviour stays.** Uploading, sync, the vault, albums and the Telegram layer are untouched; lists stay virtualised and pictures load lazily.

## Consequences

- Rows and controls are taller, so a little less fits on a screen; photos and status are much easier to see.
- The pastel tones need an ink of their own (`ink-1…5`) to pass AA; never put a raw chart colour on text.
- Landing page pictures (`public/shots`) must be made again after a visible change (`node scripts/site-shots.ts`).
- Measured before and after on 2026-12-19 (`scripts/ui-speed.ts`, 20,000 photos, processor slowed 4×, three alternating runs): same frame times (median 17 ms; 95th percentile 33 ms on Photos, 17 ms on Home and Files). Compressed size: JavaScript +0.3%, CSS +3 KB, fonts −275 KB.
- Changed on 2026-12-20 after the owner used it: smaller corners (base radius 14px → 8px, controls no longer pills), pictures in file and album cards run to the card's edges, photos keep the side margin on a phone.
