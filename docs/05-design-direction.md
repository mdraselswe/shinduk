# Design direction: Soft Bento

Feel: **a bright, well-made thing you enjoy opening.** White cards float on a softly lit page, the person's photos are large, and small pastel tiles make every list quick to scan. Chosen by the owner from three directions on 19 December 2026 ([ADR 0011](adr/0011-soft-bento-design.md)).

Replaces "Quiet Vault" (hairlines on one page colour), which was calm but looked plain: nothing stood in front of anything, and small grey titles were the only hierarchy.

## Two designs, one system

Phone and desktop share tokens, components and words, not layouts.

|           | Phone                                                               | Desktop                                                                  |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Navigate  | Floating dark bar; the tab you are on shows its name                | Floating sidebar card; icon rail from 768px; `Ctrl K` finds things       |
| Screen    | Large title beside the buttons, shrinks while scrolling             | The same bar, 84px, with the screen's tools on the right                 |
| Home      | Status, kinds of files, recent rail, shortcuts, storage             | A grid of 12: status + storage, four kinds, recent mosaic + activity     |
| Choose    | Hold to select; a floating action bar replaces the tabs             | Hover checkbox, shift-click, `Ctrl A`, right-click menu, `Delete`, `Esc` |
| Menus     | Bottom sheets that follow the finger                                | Menus at the pointer, dialogs in the centre                              |
| Photos    | 3 columns, 4px gaps, the same side margin as every other screen     | Rounded tiles with 10px gaps, month list on the right                    |
| Files     | Rows with 44px targets on one card                                  | Table with sortable columns on one card                                  |
| A picture | Swipe for the next, pull down to close, pinch or double-tap to zoom | Arrow keys, toolbar, details panel                                       |

## Tokens

- **Surfaces, back to front:** page with two soft lights at the top (`glow`), card, muted fills inside a card, floating bars, menus and dialogs. Light mode separates them with soft shadows, dark mode with a lighter surface and a thin light edge. No hairline boxes; a line only divides rows inside a card.
- **Colour:** cool greys and one brand face, a teal gradient (`face`), for the one strong thing in view: the page you are on, the main button. The hero wears `--hero`. Five pastel tones with their inks (`tone-1…5` / `ink-1…5`, through `IconTile`) tell things apart; they never carry meaning alone. Status colours only for status.
- **Type:** Plus Jakarta Sans and Anek Bangla, weights 400, 600, 700, 800. Sizes 12.5, 14.5, 17 (section titles), 20, 28 (screen titles), 34 (hero). Sentence case. Tabular numbers wherever they change.
- **Shape:** gently rounded, never bubbly: controls 8px (42px high with a mouse, 44px with a finger), large cards about 18px, smaller cards and floating bars 11 to 18px, tiles inside a card 8 to 11px. Only faces, dots, switches and progress bars are fully round. A picture in a file or album card runs to the card's edges.
- **Motion:** a card lifts a little under the pointer, a press shrinks a little, small cards arrive one after another (`rise`). Opening a screen fades and lifts its content in (`screen-in`), and the phone's tab face slides to the new tab. A screen you come back to shows its last data at once (`useLive` with `keep`) instead of a skeleton; the first time, the skeleton hands over with `appear`. Only opacity, transform and colour. The largest element on a page never animates at load. Reduced motion removes movement.
- **Icons:** Lucide; 20px on a 40px tile in lists.

## Not here

Invented numbers or trends, place names we do not know, a bell with nothing behind it, glass and blur (it makes photo grids stutter), cards inside cards, pulsing dots, uppercase labels, exclamation marks, scroll-jacking, decorative WebGL.

## Speed is part of the design

- The photo timeline draws only the rows on screen, so 50,000 photos scroll like 50.
- One menu and one viewer per screen, not one per file.
- No animation library in the app; CSS does it.
- Check with `node scripts/ui-speed.ts` (20,000 photos, processor slowed 4×). Review every screen with `node scripts/ui-review.ts <folder>`.

## Sources

Apple and Linear notes from [awesome-design-md](https://github.com/VoltAgent/awesome-design-md); the anti-pattern lists of [impeccable](https://impeccable.style), [taste-skill](https://tasteskill.dev), [hallmark](https://usehallmark.com) and [unslop](https://github.com/heydamir/unslop); the frontend-design skill. Motion galleries (lightswind, threeui, originkit, feral) were studied and left out of the app: they show effects, and this app should show photos.

## How to check a change

No Telegram account is needed to look at the app: `tests/e2e/support/demo-library.ts` fills the browser with a demo library.

- `node scripts/ui-review.ts <folder>` takes a picture of every screen (phone and desktop, light and dark, `--prefix /bn` for Bangla).
- `node scripts/ui-speed.ts` scrolls a library of 20,000 photos on a CPU slowed four times and counts slow frames.
- `node scripts/site-shots.ts` makes the app pictures on the landing page again (`public/shots`). Run it after a visible change to Home or Photos.
- `tests/e2e/library.spec.ts` opens every screen on a phone and a desktop and checks accessibility.
