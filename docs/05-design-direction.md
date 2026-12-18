# Design direction: Quiet Vault

Feel: **an app that came with the device.** The person's photos and files are the colour; the interface is quiet, exact and quick. Nothing decorates, everything answers to a touch.

Replaces the first direction ("Brass & Teak": paper background, grain, serif headings), December 2026. It looked like a landing page inside an app: 4 statistic cards, a greeting, one shared layout stretched from phone to desktop.

## Two designs, one system

Phone and desktop share tokens, components and words, not layouts.

|           | Phone                                                               | Desktop                                                                  |
| --------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Navigate  | Bottom tabs (Home, Photos, Backup, Files, More)                     | Grouped sidebar; icon rail from 768px; `Ctrl K` finds files and pages    |
| Screen    | One bar: large title beside the buttons, shrinks while scrolling    | 56px toolbar: title on the left, the screen's tools on the right         |
| Choose    | Hold to select; the action bar replaces the tabs                    | Hover checkbox, shift-click, `Ctrl A`, right-click menu, `Delete`, `Esc` |
| Menus     | Bottom sheets that follow the finger                                | Menus at the pointer, dialogs in the centre                              |
| Photos    | Edge to edge, 3 columns, 2px gaps, draggable date handle            | Grid that fills the window, month list on the right                      |
| Files     | Rows with 44px targets                                              | Table with sortable columns                                              |
| A picture | Swipe for the next, pull down to close, pinch or double-tap to zoom | Arrow keys, toolbar, details panel                                       |

## Tokens

- **Colour:** cool neutral greys and one accent, deep teal. Dark mode steps surfaces up (page, card, menu) with hairlines, not shadows. Brass only marks favourites and the logo's clasp. Status colours only for status.
- **Type:** Inter (with optical sizes, so headings are drawn tighter than text) and Anek Bangla, which has the same open, even shapes. Weights 400, 500 and 600. Sentence case. Numbers are tabular wherever they change.
- **Shape:** 4px grid. Controls 10px, cards 14px, sheets 22px. Controls are 36px with a mouse and 44px with a finger.
- **Motion:** 120, 180 and 280ms, ease out. Only opacity and transform. A press shrinks slightly. Reduced motion removes movement.
- **Icons:** Lucide, 1.75 stroke, 18px in lists and 24px in tabs.

## Not here

Greetings, statistic cards, cards inside cards, glass, glow, gradients, pulsing dots, uppercase labels, invented numbers, exclamation marks, hover-zoom on tiles, scroll-jacking, decorative WebGL.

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
