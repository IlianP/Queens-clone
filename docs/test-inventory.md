# Test inventory

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._ One entry per test file: what it pins and when to run it. `tests/README.md` describes the same suite from the other side (how to run it, environment); the two overlap and neither is complete without the other.

- `tests/logic/` — pure Node, no browser, no deps. `node tests/logic/hint-solve.mjs`
  is exactly the smoke test below: solve generated puzzles end-to-end by applying
  `computeHint` repeatedly and assert all `N` queens land on the `solution`. Run
  it after any `solver.js` / `generator.js` / `hint.js` / `game.js` change.
- `tests/logic/shipped-styles.mjs` — what the game actually serves: every
  served pool is full (50) and holds only `organic`/`blocky`/`frame` tags, and
  `mixFor()` / `stylesFor()` (read out of the sources) never name `strips` and
  both build sizes ≥ 13 from blocky alone. It exists because `strips` was
  *removed* while its grower stayed — nothing else would notice it creeping back
  through a pool rebuild or a one-word edit. Run it after any pool rebuild.
- `tests/logic/strips-style.mjs` — the (now **experimental**, not shipped)
  `strips` region-growth style: uniqueness,
  fairness (hint-solvable), contiguity, the size floor, and the invariant the
  style *is* — exactly one region is not a straight segment. Also that asking it
  for `easy` comes back honestly rated one level up rather than mislabelled. Run
  it after touching `growRegionsStrips` / `makeUniqueStrips` in `generator.js`.
  It shares its board checks with `blocky-style.mjs` via `tests/logic/lib/board-checks.mjs`.
- `tests/logic/frame-style.mjs` — the `frame` style, the newest shipped one: the
  usual invariants (unique, contiguous, rated below level 3, hint-solvable) plus
  the two things specific to it. First the look — asserted on the sample's **mean
  `edgeBound`** rather than per board, because the signature is a per-board
  yes/no that a single board may legitimately miss (hit rates run 30–99 %), while
  the mean must stay nowhere near organic's 0.86–0.90. Second, that
  `FRAME_MAX_SIZE` / `FRAME_MAX_EASY_SIZE` in `main.js` still equal
  `FRAME_MAX_FROM` / `FRAME_MAX_EASY_FROM` in `generate-levels.mjs` — it reads
  both out of the sources rather than restating them, since the whole point is
  that live generation and the pool builder agree. It also fails a board whose
  `grownWith` isn't `frame`, so a fallback board can't be mistaken for the style.
- `tests/logic/style-metrics.mjs` — the board-shape yardstick behind
  `docs/board-styles.md`: that each metric scores what its definition promises
  (hand-built boards with a known shape — a rectangular partition must read
  corners 4.0 and bboxFill 1.0), that the four reference screenshots still parse
  as unique, hint-solvable puzzles rated what the doc says and still match
  exactly the signature credited to them, and that each *shipped* style sits in
  its documented band. The bands are ranges, not fixed numbers — generation is
  random. It deliberately pins nothing about the experimental styles. Run it
  after touching any grower, `tools/lib/board-metrics.mjs`, or the references.
- `tests/logic/leaderboard-period.mjs` — the read half of `leaderboard.js`: that a
  windowed read sends `p_since` and an all-time read does **not**, that
  `created_at` becomes `at` (and its absence reads as undated), and that every
  time-scoped call fails soft to `null`. Run it after touching `leaderboard.js`
  or `docs/leaderboard-setup.sql`.
- `tests/logic/player-rank.mjs` — `fetchPlayerRank` plus the sentences built on
  it: that the RPC contract is what the SQL expects (an absent name travels as
  `''`, never null), that **every** way of not knowing fails soft to `null` (404,
  4xx, 5xx, offline, empty array, a rank outside `1..total`), and that a missing
  `is_best` reads as *true* so "not your best" is never claimed without the
  server saying so. It also checks the one thing `verify-i18n.mjs` structurally
  cannot: a rank among players carries a **counted noun**, so each pack is
  rendered at the totals where its own plural switches (`von 1 Spieler` vs
  `von 5 Spielern`; Russian at 1/2/5/21). Run it after touching
  `js/leaderboard.js`, `player_rank` in the SQL, or the `submit.donePlayers*`
  keys.
- `tests/logic/player-stats.mjs` — the player card's pure halves:
  `stripLayout()` (one dot per game, the axis ending at a round number past the
  90th percentile, outliers counted and pinned right, one best dot, lanes for
  overlaps, ticks) and the network layer (`fetchPlayerStats` parsing, the empty
  name never sent, 404/unknown → null; `top_scores`' `games` lifted per row, null
  on a server without it). Run it after touching `stripLayout` or those reads.
- `tests/logic/placeholder-names.mjs` — the "Anonym" rule: every pack's
  `score.anonymous` is in `PLACEHOLDER_NAMES` (`js/highscores.js`), that list
  equals the one in `queens_clean_name()` in `docs/leaderboard-setup.sql`, all
  three `submit_score` overloads call it, and `sanitizeName` empties a typed
  placeholder while leaving real names alone. Run it after adding a language or
  touching `sanitizeName` / section 3b of the SQL.
- `tests/logic/stats.mjs` — the play counters in `js/stats.js`: every branch of
  `statsSource` (including that it fails **closed** — an environment it can't
  place is never `web`), that a ping carries four fields and nothing
  identifying, that an unknown kind is never sent, and that the allowed kinds
  and sources still match the lists `bump_stat` accepts — it reads them out of
  `docs/leaderboard-setup.sql`, because that function drops anything else
  *silently*. Run it after touching `js/stats.js` or that SQL block.
- `tests/logic/report-target.mjs` — the guard that keeps the weekly report out
  of a public repo (`.github/scripts/report-target.js`): that a public
  destination is refused, that **every way of not knowing** the visibility
  (404, 403, 5xx, a statusless throw, a body with no `private` field) refuses
  too rather than falling through to the publish step, that a malformed
  `REPORT_REPO` never reaches the API, and — read out of the workflow, not
  restated — that the guard runs before `issues.create` and that its early step
  is unconditional so `dry_run` checks the destination as well. Run it after
  touching that script or `.github/workflows/weekly-report.yml`.
- `tests/logic/close-older-reports.mjs` — the step that leaves only the newest
  weekly report open (`.github/scripts/close-older-reports.js`): that the new
  issue is never closed, that only labelled issues are (a hand-written note and
  a PR in the same private repo stay open), that it never throws — a failing
  listing or one unclosable issue warns and the rest still close — and, read out
  of the workflow, that it runs *after* `issues.create`, that the label it
  filters by is the one the workflow applies, and that the state lookup still
  uses `state: 'all'`. That last one is the coupling: on `'open'` the window
  marker would vanish with the close and silently reset to 7 days.
- `tests/logic/weekly-report.mjs` — the weekly activity report: window
  boundaries, the record comparison, the new/returning name split, the state
  marker, and the two properties nobody would notice regressing — that the
  `client_key` hash never reaches the rendered text, and that the output doesn't
  move with the host time zone. Run it after touching `tools/weekly-report.mjs`.
- `tests/logic/verify-i18n.mjs` — the i18n guard: identical key sets across packs,
  same value *types*, every template still uses the parameters the fallback uses,
  and every key referenced from `index.html` / `t('…')` exists. Run it after
  touching any UI string.
- `tests/sql/play-stats.sql` — the counter half of the server, against the same
  kind of **throwaway** local Postgres: that only valid bumps land (invalid ones
  are dropped silently by design, so nothing else would notice), that `web`,
  `test` and `dev` stay in separate rows, that `anon` may bump but may not read,
  that the 60-per-minute rate limit bites, and that re-running the setup file
  keeps the counters. Run it after any change to section 8 of that SQL file.
- `tests/sql/player-rank.sql` — `player_rank` against the same kind of
  **throwaway** local Postgres: the real 8×8-hard shape (ten entries, three
  players), that a worse re-run keeps the player's place and reports
  `is_best = false`, that the key normalises case and whitespace, that **empty
  names never merge** (three anonymous rows are three players, not one), that a
  tie between two players gives them *different* places with the older in front,
  and that an unknown player yields no row at all rather than a guess. Two
  regressions have their own blocks, both found in review and both reproduced
  before they were fixed: a player named `row:<id>` must not merge with the
  anonymous row of that id, and two anonymous clients on the same score must each
  get their *own* rank via `submission_id`. Closes with an independent
  cross-check: the rank must equal the position a window function gives the same
  row — and that derivation carries the composite key too, since with a text
  prefix it would reproduce the same bug and confirm it instead of catching it.
  Run it after any change to section 5c of the SQL.
- `tests/sql/top-scores-cap.sql` — the per-player cap on `top_scores` against the
  same kind of **throwaway** local Postgres: the measured shape (34/5/2 rows from
  three players → 17 each), one cap for case/whitespace variants of a name,
  anonymous rows never capped, 60 players → one row each, a lone player uncapped,
  the `p_since` window counting its own players, the shown rows being each
  player's best, and nothing deleted. Since December 2026 also the **mature
  bucket** rule (99 submissions keep the dynamic cap, the 100th switches to one
  row per player — on the period tab too, anonymous rows still each shown, other
  buckets untouched) and `queens_clean_name` storing a typed placeholder empty;
  checked to fail with the threshold raised. Run it after any change to
  sections 3b, 5 or 5a.
- `tests/sql/player-stats.sql` — `player_stats()` and `top_scores().games`
  against the same kind of **throwaway** local Postgres: games / best / median /
  rank / players / total games / boards with case-insensitive names, the
  player's own scores in order, `last_day` a **date** (no time of day leaves the
  server), no row for an empty, null or unknown name, and `games` counted per
  player in the shown slice (window included; anonymous always 1). Run it after
  any change to section 5 or 5d.
- `tests/sql/check-penalty.sql` — the check surcharge on the server, against the
  same kind of **throwaway** local Postgres: `queens_check_penalty` is one second
  per row, the eight-argument `submit_score` stores `checks` and scores them, the
  seven-argument call (a solve without checks) still stores 0, `top_scores`
  returns the count, a negative count is `bad counters`, and a re-run moves no
  score. Run it after touching sections 3/4/4c/5 of the SQL.
- `tests/logic/theme.mjs` — the theme preference in `js/settings.js`:
  `effectiveTheme` (a pin beats the device, `auto` defers to it) and `nextTheme`
  (the top-bar button flips what the player *sees* — never a dead tap — and lands
  on `auto`, not a redundant pin, when that is what the device shows), plus that a
  stored value is validated on load. Run it after touching either function or
  `THEMES`.
- `tests/browser/theme-toggle.mjs` — the button's wiring: `data-theme` on `<html>`,
  icon, accessible name and stored value move together; a pinned pick is on
  `<html>` before `main.js` runs (the inline script in `index.html`); the icon
  follows the device while nothing is pinned; German names; and the five-button
  top bar stays inside the viewport at 320–640 px. Run it after touching the
  button, `applyTheme()` or the top bar.
- `tests/logic/tap-cycle.mjs` — the two cell cycles in `js/game.js`: `tap()`
  (dot first) and `tapQueenFirst()` (queen first, Voice Mode's option).
- `tests/sql/rank-order.sql` — the server half: applies
  `docs/leaderboard-setup.sql` to a **throwaway** local Postgres (it truncates
  `public.scores`, never point it at the live project) and asserts that
  `submit_score`'s rank equals the row's position in `top_scores` across nine
  colliding submits, that `score_counts` agrees with the windowed list, and that
  re-running the file keeps existing rows. The header carries the initdb
  commands. Run it after any change to that SQL file.
- `tests/browser/onboarding-tips.mjs` — settings always reopen scrolled to the
  top (`openSettings` resets `scrollTop` *after* `show()`), and the first solve
  on a device shows the `win.tip.first` hint (`renderDiscoveryTip` in `main.js`;
  a second one, `win.tip.again`, on the 5th solve while still on the default
  size/difficulty — counted from the solve history, so pre-existing players
  aren't greeted as newcomers).
- `tests/browser/player-card.mjs` — the player card and "×N" badge as seen:
  a named row's name is a labelled button, an anonymous one plain text,
  `.score-name` still holds only the name, badges only above one game; the card's
  tiles, strip (one dot per game, one best, the median label) and foot line; ✕,
  backdrop and Escape each close it and leave the Bestenliste open; one game →
  the short line; a 404 → a quiet line; and at 320px in fr/ru/pt/es the card
  fits and a badge never squeezes the name away. Stubs every RPC.
- `tests/browser/win-card-layout.mjs` — the win card's vertical layout at the
  reported desktop size and four phone sizes, with the two-line "not your best"
  status sentence on the global tab: no part of the card other than the list is
  shorter than its own content (the squeezed status line that once slid under
  "Neues Spiel"), no two parts overlap, and the list keeps its 96 px floor. See
  "List length is a layout question" below. It was checked to fail on the
  pre-fix CSS at every size.
- `tests/browser/tutorial.mjs` — the guided tutorial end to end at 390/375/320 px
  (see "The tutorial" below): offer → each guided step lets only its own taps
  through → state-driven advance → nothing scored → exit starts a real game →
  restart from settings; and that the coach card never overlaps the board.
- `tests/browser/double-tap-zoom.mjs` — iOS zoomed the page on a quick double
  tap on a cell (iOS ignores `user-scalable=no`). Guarded by `touch-action:
  manipulation` on `<html>` plus a non-passive `touchend` on the board that
  cancels the event; Chromium never zooms here, so the test asserts those two
  guards (and that taps still land) rather than the zoom itself.
- `tests/browser/` — Playwright driving the real DOM. Playwright + Chromium are
  **environment-provided** (fixed `/opt` paths, no repo dependency), so these run
  only in that kind of environment. `board-helpers.mjs` encapsulates the fiddly
  parts (pointer capture on the board, the tap cycle). See `tests/README.md`.
