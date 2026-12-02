# UI notes: tutorial, visual language, hints, sharing

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._

### The tutorial

A one-minute guided first game in `main.js` ("Tutorial" block). It runs on the
**real** board, `Game` and input code on a fixed 5×5 (`TUT_REGION`, verified
unique and easy): the tutorial only gates which cells a tap/swipe may touch in
the guided steps (`tutorialAllows`, called from `endDrag` and `paintCell`),
highlights cells, and narrates in a bottom coach card (`#tutorial-card`).

- **Steps advance from board state, not tap counts** — `tutorialOnBoard()` runs
  at the end of every `updateBoard()`, so undo, reset, a swipe or an applied hint
  land in a sensible step (removing the first queen drops back to step 2).
- **Nothing is scored**: `onWin` hands off to `tutorialWin()` before any stat,
  history or win card; the clock is frozen and `.status`/price badges are hidden
  via `html.tutorial-on`. The tutorial Game runs with quick mode **off** so every
  tap does exactly what the card says; the done card then explains quick mode.
- **Starting it must stop the intro**, not just bump `genToken`: the intro's rAF
  loop isn't tied to the token, so a tutorial started from settings while a real
  board was still in its compute phase kept spinning and shrinking the 5×5
  forever. `startTutorial()` calls `intro.stop()`, which cancels the loop, puts
  the board upright and releases a `newGame()` parked in `reveal()`.
- **Highlights must end.** A wrong tap shakes the glowing cells (`tut-shake`):
  one shake, removed on `animationend` and by `clearTutorialMarks()`. It used to
  carry its own *infinite* pulse and never be removed, so a nudged cell kept
  blinking through every later step and past the end. The hint button's pulse in
  free play is three beats and stops on first use. `tutorial.mjs` fails on any
  endless animation left on the finished board.
- **Step 3 asks for every blocked cell** (all 9: row, column, diagonal), not just
  the three in region B — the card explains all three rules, so the board must
  ask for them; region B is only pointed at in step 4 (`TUT_REGION_B`).
- **One exit**: `newGame()` calls `endTutorial()` first, so every route to a real
  board (card button, "Neues Spiel", settings) leaves the tutorial cleanly.
- **The offer** (`#tutorial-welcome`) appears instead of the first board on a
  device with no solve history and no `queens-clone-tutorial` flag. It is skipped
  under `navigator.webdriver` so every other browser test boots into a game;
  `?tutorial` forces it. Re-entry: ⚙ → `#settings-tutorial`.
- On short phones the 5×5 board is capped at 46vh in tutorial mode so the coach
  card never covers it (320×568 overlapped by 50 px before).

### Visual language (2026-09 design pass)

Icons are **line SVGs, not emoji**: `decorateIcons()` in `main.js` strips the
emoji the language packs put in front of button labels (`stripEmoji`) and
prepends an `svgIcon(...)`, so the packs stay untouched and the pack text stays
the one source of the label. It must run **after** `data-i18n` (which resets
`textContent`) and **before** `decorateHintButton`/`decorateCheckButton`.

- Region colours reach the cell as the custom property `--reg`; the dark theme
  derives its tone in CSS (`color-mix`) rather than filtering the whole board.
  `PALETTE` and `COLOR_KEY_TO_HEX` (Voice Mode colour words) must stay in step.
- The hint/check price is a **badge** (`ui.hint.cost`, `+24 s`), not bracketed
  text (the old `ui.hint.costLabel` key was removed as unused). Keep it *inside* the
  button's box — a negative offset inflates `scrollWidth` and the fit tests read
  it as clipped.
- **Theme button** (top bar, after the speaker). The CSS carries both palettes —
  the OS preference by default, `data-theme="light|dark"` on `<html>` winning over
  it. `settings.theme` is `auto` (no attribute) / `light` / `dark`. The button is a
  **flip of what the player sees** (`nextTheme`), not a three-way cycle — on a dark
  device `auto` and `dark` look the same, so a cycle would have a dead tap — and
  a flip that lands on the device's own look is stored as `auto`, so the page keeps
  following the device (and the icon listens for it changing). Icon and tooltip
  say how it is now, the accessible name says what a press does (as the sound
  button). A tiny inline script in `index.html` sets a pinned `data-theme` before
  first paint; it duplicates the storage key on purpose and the browser test pins it.
- Solved state (`.board.solved`, one `win-shine` sweep) and `haptic()` follow the
  sound preference and `prefers-reduced-motion`.

### Hint data shape

`computeHint` returns `{ kind, technique, title, text, targetCells, reasonCells,
lineCells, excludedCells, applyLabel }`. `kind` is one of `place` /
`eliminate` / `mistake` / `none`. `technique` names the deduction that produced
it (`naked-single` / `confinement` / `dead-end` / `crowding` / `reveal` /
`mistake` / `solved`) — the UI ignores it, and it exists so tooling can ask
which deductions a style's geometry actually runs on without branching on a
translated title, which the i18n rules rightly forbid. The UI already loops over **all**
`targetCells`, so a single `eliminate` hint may legitimately mark several cells
at once (e.g. every cell that dead-ends the same unit) — plural copy and the
apply-label plural are handled in `hint.js`/`elimHint`.

### Sharing (the QR code) and the project link

The settings card's title row carries a small ⓘ button on the right, level
with the heading (`.settings-head`, `#open-qr`), which opens a second overlay
on top of the settings — `#qr-overlay`, z-index 21, with the settings staying
visible behind it, so closing it returns there rather than to the board. That
is why Escape has to close it **first and return**, and why `closeSettings()`
also hides it: it's a child dialog, never a sibling. The button/overlay id
(`open-qr` / `qr-overlay`) predates the icon swap and still reflects the
overlay's original, QR-only purpose — left as-is rather than renamed for a
content addition.

The overlay covers two purposes that share one dialog rather than two: sharing
the game (QR code + link, unchanged) and, below a divider, a one-line pointer
to the GitHub repo (`qr.repoHint` + a plain link, both scoped by the `qr.*`
i18n keys) for players who want to file an issue or open a PR — see
`CONTRIBUTING.md` at the repo root for what a human contributor needs. The
button icon is an info circle (ⓘ) rather than a QR glyph now that the overlay
is about more than sharing; its `qr.button` aria-label/title changed to match.

**The app ships no QR generator.** The address is fixed (GitHub Pages), so the
code is fixed too: a plain `<svg>` in `index.html`. `tools/generate-qr.mjs` is a
dev-only, dependency-free byte-mode encoder that produces it —
`node tools/generate-qr.mjs` prints the SVG, `--check` verifies index.html still
carries the current one. Regenerate and paste it in **if the site's URL ever
changes**, and update the visible link under the code (two independent strings —
`tests/logic/qr-code.mjs` checks they agree).

A wrong QR code still *looks* like a QR code, which is why the test decodes
rather than compares: `tests/logic/qr-code.mjs` reads the finished matrix back
the way a scanner does (unmask, lift the format bits, de-interleave, read the
byte segment) with no code shared with the encoder, then asserts index.html
embeds exactly the code for the live URL. The rendered end of it —
that the browser paints something a real scanner reads at phone size, in both
themes — was verified with a headless render decoded by jsQR; that check needs
dependencies this repo doesn't carry, so it isn't committed. If you change the
SVG output (colours, quiet zone, sizing), redo it rather than trusting the eye:
the quiet zone and the light plate are the parts a dark theme silently eats.

### What `js/main.js` wires (the full description)

_The architecture table in `CLAUDE.md` now carries a short version of this; this is the original, complete one._

Wires generator + game + hint + highscores + leaderboard + audio + voice to the DOM: rendering, input, timer, hint card, win/score screen, Bestenliste modal, sound toggle, QR share dialog, voice panel + coordinate labels (per-cell corner labels or an edge ruler — the `.board-stage` wraps the board so the rulers sit outside the intro rotation), the hint-cost surfaces (price tag on the button, the flying `+30 s` pill, the effective-time clock — see "Highscores / leaderboard"), debug export (with an optional `debugExtended` journal — the last 20 voice/board events: **every** heard final incl. ones that changed nothing (op `gehört`) plus effect entries, the raw voice transcript, replay-skips, and exactly what each undo removed; back-to-back coordinate finals also carry a short replay guard so a re-finalise doesn't double-apply). Voice commands route into the **same** internal calls a tap/button makes — no duplicate game logic
