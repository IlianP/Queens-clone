# Board sizes above 12 and the "cells are small" hint

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._

### Board sizes above 12

`MAX_SIZE` is 14. Two independent questions, and they get opposite answers:

- **Can we build one?** Yes, but only offline. Sizes 13/14 used to exist
  because `strips` built them in ~0.3–1 s; since strips was removed they are
  **blocky only** (`BLOCKY_ONLY_SIZE` in `main.js`, `BLOCKY_ONLY_FROM` in
  `generate-levels.mjs`). Measured per accepted hard board: blocky ~15 s at 13,
  ~60 s at 14; organic ~70 s / ~170 s. So the pools carry them (the builder gives
  those sizes a 30 s / 60 s budget per run, `budgetFor`), and live generation is
  only the fallback for a pool that failed to load — `newGame()` budgets 20 s /
  60 s there, because anything shorter just drops into the generator's organic
  last-resort loop, which is slower still. Slow on that path, accepted as rare.
  `HARD_ONLY_FROM` already covered them: like 12, an easy/medium board that size
  essentially doesn't exist.
- **Should we stop someone picking one?** **No.** Every size is pickable on every
  screen. The app measures what a cell would render at and *says so*
  (`updateSizeHint` → `settings.size.tight`, below the threshold `tightCellLimit`
  picks for this pointer and size); it does not decide.

That second answer is a deliberate reversal, and the reasoning is worth keeping
because the first instinct is to cap:

- **A cap here is a judgement the code cannot make.** "Too small" depends on
  eyesight, thumbs, whether someone zooms, and whether they're using a mouse on a
  narrow window. None of that is measurable from `offsetWidth`.
- **It was also hiding the feature.** A capped slider just stops, with no
  explanation — so a phone player would never learn that 13 and 14 exist, and
  someone who plays on both phone and laptop sees the option silently vanish.
- **It isn't protecting anything.** Measured on a 390×844 phone at 14×14: cells
  render at 25.8 px, the page has no sideways overflow, the board sits clear of
  the top bar and fully on screen, and a single tap marks exactly one cell. It is
  small, not broken. `tests/browser/board-size-hint.mjs` pins all of that, so the
  evidence stays checkable rather than remembered.
- **The old cap contradicted the app's own precedent anyway.** 12×12 on a 320 px
  phone has always rendered at 24 px, below the 36 px floor the cap enforced for
  the new sizes only. A rule you have to exempt your own shipped defaults from is
  the wrong rule.

#### The threshold follows the pointer, not just the screen

There are **three** figures, and `tightCellLimit(N)` picks one per call. They are
not one number with exceptions — each answers a different question:

| constant | px | applies to |
|---|---|---|
| `TIGHT_CELL_PX` | 28 | a cursor, any size |
| `TIGHT_CELL_PX_TOUCH` | 32 | touch, up to `HARD_ONLY_SIZE` columns |
| `TIGHT_CELL_PX_TOUCH_BIG` | 40 | touch, above `HARD_ONLY_SIZE` columns |

`TIGHT_CELL_PX` is 28 because 24 px is the smallest cell this app has ever
shipped, so the hint fires a little above what the game already asks of people.
It therefore *also* fires for a few pre-existing small-screen combinations. That
is intentional: the sentence is true there too, and it is a hint, not a limit.

**32 for touch** is the same reasoning applied to the right instrument: a
fingertip's contact patch stays roughly constant however big the screen is,
while a cursor is exact, so the measurement that reads comfortable under a mouse
can be fiddly under a thumb. The visible consequence is that 12×12 — the default
at the hard-only boundary — now gets hinted on a 390 px phone (29.9 px) where it
didn't before. Accepted, same as above: it is true there.

**40 above 12 columns on touch** is the one that is *not* about the threshold at
all, and the distinction is the whole point. It exists because the **measurement**
is the weak part: `cellPxFor` returns CSS pixels, and how many of those a device
spreads across its glass is the vendor's density calibration, not a fact about
the screen. A large Android flagship can report a wider viewport than an iPhone
of similar physical size, so its 13×13 clears 32 px while the cells sit under
exactly the same thumb — the reported symptom was the hint staying silent on a
big phone where 13/14 genuinely play cramped. **No px threshold can detect that,
because the distortion is in the unit itself**, and there is no browser API for
physical size to escape to: `devicePixelRatio`, `screen.width` and
`matchMedia('resolution')` are all defined against this same CSS reference pixel.
So the only honest answer is a margin — 40 is 32 plus room for ~25 % of that
drift, and it lands just under the platform touch-target minima (44 pt iOS,
48 dp Android) while staying below what a tablet renders at these sizes.

**The tablet is the case that must not fire**, and it is what bounds 40 from
above: 45–49 px there is genuinely roomy, and a hint on it would be the false
positive that teaches players to ignore the real ones. Don't raise 40 without
re-checking that row.

Measured, with `.board-xl` — ⚠ hinted under a cursor, ✱ additionally hinted
under a thumb:

| screen | 12 | 13 | 14 |
|---|---|---|---|
| 320×568 | 24.5 px ⚠ | 23.2 px ⚠ | 21.5 px ⚠ |
| 390×844 | 29.9 px ✱ | 28.2 px ✱ | 26.2 px ⚠ |
| 430×932 | 33.0 px | 31.1 px ✱ | 28.9 px ✱ |
| 500×980 (big phone) | 38.3 px | 36.2 px ✱ | 33.6 px ✱ |
| iPad / laptop / desktop | 46.7 px | 49.2 px | 45.7 px |

(13 is *larger* than 12 on a roomy screen: `.board-xl` gives boards above 12
columns `min(94vw, 78vh, 640px)` instead of `min(92vw, 70vh, 560px)`. That only
happens where the **cap** binds, though — 560→640 is +14 %, more than the 7.7 %
the extra column costs. On a phone the *viewport* binds, where the same bump is
only 92vw→94vw, so 13 comes out smaller than 12 and the phone rows fall.)

The hint is the one `.field-hint` in the settings card that is rendered in red
(`.field-hint.warn` → `--danger-text`), because the card is otherwise a wall of
grey explanatory hints and this is the only one that has to be *noticed* rather
than read in passing. `--danger-text` is a second red on purpose: `--danger` is
tuned to be seen as a shape (a conflict outline, a queen, a status pill) and as
small text reaches only ~4.2:1 on the panel, under AA — the text variant is
5.9:1 light / 6.9:1 dark and is redefined per theme, which `--danger` is not.
Don't collapse them, and don't reach for weight instead: bolding it makes the
card look like it has two headings.

The pointer is read **live** (`matchMedia('(pointer: coarse)')` per call), not
cached at boot: it reports the *primary* pointer, so a tablet that just gained a
trackpad answers with the pointer it has now. A touchscreen laptop driven by its
trackpad reports `fine` and gets 28, which is the right answer for a cursor.
`tests/browser/board-size-hint.mjs` runs the same 390 px viewport under both
pointer types for exactly this reason, and asserts the browser really reports
the pointer each block assumes — without that, a block would silently test the
other branch and still pass.

Two traps:

- **`offsetWidth`, never `getBoundingClientRect()`.** The board carries the intro
  animation's `rotate`/`scale` transform, and a rect read mid-intro comes back
  scaled (0.71× at its smallest) — which would make every size look cramped and
  fire the hint everywhere. This cost a debugging round.
- **`cellPxFor` measures the real element**, toggling `.board-xl` on and off
  around the read, rather than restating the CSS formula in JS. Keep it that way:
  the two would drift the first time either cap moves.

`MAX_SIZE` is the single source for both size sliders' `max` (set from JS at
boot; the `max="14"` in `index.html` is only the no-JS baseline). Two more things
are sized by it and would fail silently if they fell behind: `PALETTE` in
`main.js` (one colour per region — the two entries added for 13/14 were picked by
measuring ΔE, see the comment there), and **Voice Mode's grammar** —
`VOICE_COL_WORDS` / `VOICE_NUM_WORDS` in `js/voice.js` have to name every column
and row, or the far edge of a big board is simply unsayable. Nothing at runtime
compares those, so `tests/logic/voice-parse.mjs` asserts
`VOICE_MAX_SIZE >= MAX_SIZE` and that every column up to `MAX_SIZE` parses.

The **Bestenliste** size slider goes to `MAX_SIZE` too: it browses results,
including the global list, so a phone should be able to look at a 14×14 board
someone else played.

`docs/leaderboard-setup.sql` bounds the board size in **three** places, and they
do not fail the same way — which is why the third one was missed once already:

- `submit_score` and `submit_score_v2` raise `bad size` (P0001 → HTTP 400). That
  is **loud**: `submitScore` reports it as *refused* rather than "unreachable"
  (`rejectionCopy` maps it and offers no pointless retry), the result still
  lands in the local list, and Debug mode drops the whole thing in the clipboard.
- `bump_stat` drops the ping with a bare `return`. That is **silent** by design —
  a counter can't usefully answer an error — so a size the client can play but
  the server won't count produces no counter at all: no error anywhere, just a
  hole in the weekly report. Sizes 13/14 shipped that way for one commit.

All three must move with `MAX_SIZE`. `tests/logic/stats.mjs` now reads all three
bounds out of the SQL and compares them against `MIN_SIZE`/`MAX_SIZE`, so the
silent one cannot drift again. Everything stays optional at runtime as usual: the
game is fully playable against an un-migrated server, and only the global list
and the play counters miss the two new buckets until the file is applied — see
"Rolling the SQL out" below for how that now happens.
