# CLAUDE.md

Guidance for Claude Code when working in this repository. Keep this file
current when the architecture or workflow changes.

## What this is

A browser clone of the LinkedIn game **Queens**: a static site in plain
HTML/CSS/JavaScript with **no build step and no dependencies**. It uses native
ES modules and ships as-is to GitHub Pages. Player-facing text is **localised**
(English, German, French, Spanish, Portuguese, Russian — see "i18n" below) —
never hard-code a UI string, add a key to every language pack instead. Two
surfaces stay single-language on purpose: Voice Mode (German) and the debug
journal (German); both are documented below.
`README.md` is English, `README.de.md` the German original — keep them in step.

Live site: https://ilianp.github.io/Queens-clone/

## Rules of the game (the invariants all code upholds)

On an `N × N` board split into `N` contiguous colour regions, place `N` queens:
exactly one per **row**, one per **column**, one per **colour region**, and no
two queens may **touch** — not even diagonally (king-move adjacency). Every
generated puzzle has **exactly one solution** and is solvable by pure logic.

## Run it locally

ES modules don't load over `file://`, so serve over HTTP:

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

There is **no linter or package.json** — the site ships with no build step and
no dependencies. There is, however, a **developer test harness in `tests/`**,
and a minimal CI workflow (`.github/workflows/ci.yml`) runs the `tests/logic/`
half of it (`logic-tests` job) on every push and PR — see "Git / workflow" below
for how that gates merges to `main`. `tests/README.md` says how to run the suite
(browser tests need the environment's Playwright/Chromium); **`docs/test-inventory.md`
says what every single test pins and when to run it** — check both before
re-deriving how to drive things.

Run these after touching:

| You touched | Run |
|---|---|
| `solver.js` / `generator.js` / `hint.js` / `game.js` | `node tests/logic/hint-solve.mjs` (solves generated puzzles purely by applying `computeHint`) |
| a pool, or `mixFor` / `stylesFor` | `node tests/logic/shipped-styles.mjs`, then `node tools/verify-levels.mjs` |
| a region grower or `tools/lib/board-metrics.mjs` | `blocky-style` / `frame-style` / `strips-style` / `style-metrics` (all `tests/logic/`) |
| any UI string | `node tests/logic/verify-i18n.mjs` |
| `js/voice.js` | `node tests/logic/voice-parse.mjs`, `voice-local.mjs`; browser: `voice-mode.mjs`, `voice-local.mjs` |
| `js/highscores.js` | `percentile.mjs`, `placeholder-names.mjs`, `player-stats.mjs`; browser `win-feedback.mjs`, `player-card.mjs` |
| `js/leaderboard.js` or `docs/leaderboard-setup.sql` | `leaderboard-period.mjs`, `player-rank.mjs`, `player-stats.mjs`; the SQL files in `tests/sql/` (throwaway local Postgres only — header of each file) |
| `js/stats.js` | `node tests/logic/stats.mjs` |
| the win card / `.win-card` CSS | `node tests/browser/win-card-layout.mjs` |
| the weekly report or its workflow | `report-target.mjs`, `close-older-reports.mjs`, `weekly-report.mjs` |

To verify logic changes you can also run a module directly with Node (it's plain
ESM) and drive it with a real puzzle state — e.g. the debug JSON the game can
copy (⚙ → debug mode). Prefer this kind of behavioural check over eyeballing the
diff. **Browser tests that assert on visible copy must pin a locale**
(`openGame({ locale: 'de-DE' })`); every browser test that lets a score submit
succeed must stub `player_rank` and `bump_stat` (`stubStats`), or it talks to the
live project.

### Testing a branch on mobile (always offer this)

This is a visual, touch-first game, so **whenever proposing how to test a branch,
always include a way to test it on a phone** — don't only give localhost steps,
and don't make the user ask for it again. The established method: bundle the
branch into **one self-contained HTML file and publish it as an Artifact**, then
hand over the link. The bundle is built, never hand-written (concatenated sources,
inlined level pools, classic Blob-URL worker, a `<meta charset>`, the online
leaderboard disabled by the Artifact's CSP); verify it in a mobile-sized
Playwright viewport before publishing. Recipe, constraints and the `--style`
trial bundles: **`docs/mobile-testing.md`**.

## Architecture

Pure logic modules have **no DOM access**; `main.js` is the only file that
touches the DOM. Data model throughout: `region[r][c]` = region id, and a
puzzle solution is `cols[r]` = the column of the queen in row `r`.

| File | Role |
|------|------|
| `index.html` | Page skeleton |
| `css/styles.css` | Layout, responsive/mobile design |
| `js/solver.js` | Rules, unit lists, solution counting (uniqueness), human-style deduction solver + difficulty rating |
| `js/generator.js` | Generates puzzles with a guaranteed-unique solution at a target difficulty (runtime fallback + pool builds); shipped region-growth styles `organic` / `blocky` / `frame` plus experimental ones (`strips`, `quilt`, `voronoi`), see below — mixing is a *pool*-level concern, the generator only ever grows one style per call |
| `js/levels.js` | Serves precomputed puzzles from `levels/` with a random D4 rotation/mirror per draw; session shuffle-bag; `drawLevel` resolves `null` on any failure |
| `levels/` | Precomputed pools, one JSON per size × difficulty (built by `tools/generate-levels.mjs`, checked by `tools/verify-levels.mjs`). Shipped pools are **mixed**: an even split of the styles that bucket has, each entry tagged `t` — see "Mixing the styles" |
| `js/game.js` | `Game` class: interactive state, quick-mode auto-marks, conflict + dead-unit (region/row/column) + win detection, and `hasError(solution)` — the pure yes/no behind the "Prüfen" status (rules + solution-aware, reveals no position) |
| `js/hint.js` | `computeHint(...)` → the simplest next deduction as structured data the UI renders and explains |
| `js/highscores.js` | Score model (`computeScore` = time + hint penalty; mistakes are counted, not charged) + local top list (`MAX_LOCAL_ENTRIES` = 50) per `(size, difficulty)` in `localStorage`, plus the **solve history** behind the relative feedback (`recordSolve` / `getPersonalStats` / `percentileBetter` / `globalPercentile`); pure logic. History entries are **dated** (`[score, at]`, or a bare `score` for the undated ones — see "Time in the score data") |
| `js/leaderboard.js` | Optional global leaderboard via Supabase REST; **network layer**, no DOM. Reads (`fetchTopScores` — optional `{ since }` window, `created_at` and `games` per row — `fetchBucketCounts`, `fetchPlayerRank` — the rank among **players** rather than entries — and `fetchPlayerStats` behind the player card) fail soft to `null` (offline/unconfigured/CSP/SQL-not-re-run) so the game stays local-only — mirrors `drawLevel`'s fallback. `submitScore` fails soft too, but to `{ failed: true, attempts }` rather than a bare `null`, so a caller can tell *why* — `attempts` is every `rpcOnce()` try (HTTP status / retriable / error text); `main.js`'s `copySubmitFailureDebug` is the consumer |
| `js/i18n.js` | Translation layer: `t(key, params)`, `resolveLanguage`, the pack registry. **Pure** — no DOM, no browser globals at import time, so Node can import it (`js/hint.js` depends on it and the logic tests import that). Mirrors the audio/voice/leaderboard layering |
| `js/i18n/en.js`, `de.js`, `fr.js`, `es.js`, `pt.js`, `ru.js` | The language packs. Flat `key → string \| (params) => string` maps, one identical key set per language — `tests/logic/verify-i18n.mjs` fails CI otherwise. Each pack owns its own plural/ordinal/percent helpers and its own noun choices; every pack pins the piece to the local name of the *n*-queens problem (`dame` / `reina` / `rainha` / `ферзь`). See "Grammar lives in the pack" below for what that buys |
| `js/settings.js` | Preferences (language/size/difficulty/quick mode/debug/sound/theme/voice) + last nickname in `localStorage` — highscores live in their own key; no live game state is persisted. Settings sub-options sit in a `.sub-options` group under their parent switch (Voice Mode's three in a `<details>` fold, Debug's one in a plain group) and the **group** hides via the `hidden` attribute — `.sub-options[hidden]` / `.field[hidden]` must win over their `display` rules, or they'd stay visible |
| `js/audio.js` | Minimalist sound effects synthesised on the fly with the Web Audio API (no asset files, CSP-safe in the Artifact); **audio layer, no DOM**. Muting is an in-memory flag driven by the `sound` preference; every call fails soft so audio never blocks the game |
| `js/voice.js` | Voice Mode (Beta): `parseVoiceCommand(transcript, N)` is a **pure** German-transcript → command parser (Node-testable); `createVoiceController(...)` / `voiceSupported()` wrap the Web Speech API as a recognition layer that fails soft where it is missing; `pickVoiceAlternative` chooses among the recogniser's alternatives. Grammar, mis-hearing handling, the replay guards and the experimental on-device switch: **`docs/voice-mode.md`** |
| `js/stats.js` | Anonymous play counters ("pings"): `bumpStat(kind, {size, difficulty})` posts a counter increment to `bump_stat`, `statsSource(env)` is the **pure**, Node-testable rule that decides whether a page counts as `web` / `test` / `dev`. **Network layer, no DOM**, fire-and-forget — returns nothing, so no caller can await a counter — and fails soft everywhere, including a one-shot latch that stops asking after a 404/401/403. Reads `js/leaderboard.js`'s exported `SUPABASE_*` config rather than keeping a second copy. See "The weekly activity report" |
| `js/main.js` | Wires generator + game + hint + highscores + leaderboard + audio + voice to the DOM: rendering, input, timer, hint card, win/score screen, Bestenliste modal, QR share dialog, voice panel, the hint/check cost surfaces, the tutorial, debug export (with the optional `debugExtended` journal). The only file that touches the DOM. Voice commands route into the **same** internal calls a tap/button makes — no duplicate game logic |

### Difficulty ↔ solver ↔ hint (keep these aligned)

Difficulty is defined by the deduction techniques a puzzle *requires*, and the
same technique ladder appears in three places that must stay consistent:

- **easy** — only "naked single" (one cell left in a unit).
- **medium** — also line↔region confinement.
- **hard** — also a look-ahead / contradiction (dead-end) step.

`solver.js` rates a puzzle by which techniques solve it; `generator.js` targets
a difficulty using that rating; `hint.js` offers exactly these techniques (plus
Hall-set "crowding" and an honest reveal fallback) so a human-followable hint
always exists. If you add or change a technique, update all three so ratings,
generation, and hints don't drift apart — **and regenerate the pools**
(`node tools/generate-levels.mjs`, then `node tools/verify-levels.mjs`),
otherwise the puzzles shipped in `levels/` keep the old ratings.

## Topic notes — read the linked doc before touching the topic

Each block is the short list of rules that have already cost someone a debugging
round; the doc behind it has the reasoning, the measurements and the history.

### Board generation, styles and pools → `docs/board-generation.md`, `docs/board-styles.md`

- **Difficulty is techniques, style is geometry**, and they are independent
  (`generatePuzzle(N, difficulty, { style })`). Shipped styles: `organic`,
  `blocky`, `frame`. `strips`, `quilt`, `voronoi` are **experimental**: reachable
  by `{ style }`, never drawn by `mixFor` / `stylesFor` / `randomStyle()`, and no
  pool holds one (`shipped-styles.mjs` pins that).
- Shipped pools are **mixed** (an even split of the styles a bucket has, each
  entry tagged `t`; the tag is provenance only). From **size 13** a bucket is
  blocky alone; `frame` stops at size 10 (9 on easy) — a *cost* ceiling.
  `FRAME_MAX_*` in `main.js` and `generate-levels.mjs` must agree
  (`frame-style.mjs` fails otherwise).
- Blocky **easy keeps `minSize: 1`** — raising the floor silently turns easy into
  medium. `generatePuzzle` puts fairness above style and reports the style that
  really grew the board as `grownWith`; measure `sampleStyle`, never a raw mean.
- **Sizes 12 and up are hard-only.** `drawLevel` serves pool entries under a
  random D4 symmetry and resolves `null` on any failure, so live generation is
  only a fallback. `js/levels.js` is concatenated into the Artifact bundle: **no
  `import.meta`, no top-level name collisions.**
- After changing a technique or the rating: regenerate the pools
  (`node tools/generate-levels.mjs`, then `node tools/verify-levels.mjs`).
- A new *look* is judged with `docs/board-styles.md` (nine shape metrics, signature
  distance, `--erosion`, pool hit rates), not by eye — **the uniqueness repair
  gets the last word**.

### Board sizes above 12 → `docs/board-sizes.md`

- `MAX_SIZE` (14) is the single source for both size sliders; these move with it
  or fail silently: `PALETTE` in `main.js`, Voice Mode's column/row words
  (`voice-parse.mjs` asserts it), and **three** size bounds in
  `docs/leaderboard-setup.sql` (`submit_score`, `submit_score_v2`, and `bump_stat`,
  which drops a bad ping without any error; `stats.mjs` compares all three).
- **Every size stays pickable** — the app *says* when cells get small
  (`updateSizeHint` → `settings.size.tight`), it never caps. Thresholds follow the
  pointer (`tightCellLimit`: 28 px cursor, 32 touch, 40 touch above 12 columns);
  don't raise the 40 without re-checking that a tablet does not get the hint.
- Measure with **`offsetWidth`, never `getBoundingClientRect()`** (the intro
  animation scales the board), and let `cellPxFor` measure the real element rather
  than restating the CSS formula.

### i18n → `docs/i18n.md`

- **Never hard-code a UI string**: add the key to every pack (`js/i18n/*.js`) and
  run `node tests/logic/verify-i18n.mjs`. `index.html` carries the English
  baseline; `applyTranslations()` swaps it at boot, and changing the language
  **reloads the page** (confirm first when a game is running).
- Composed sentences are **functions per language**, not `%s` templates; plurals
  and declension live in the pack that needs them — no shared plural engine, no
  case parameter on `t()`. Units travel as kinds (`'region' | 'row' | 'col'`);
  never branch on a translated string.
- **Voice Mode is German-only** (a German speech grammar, gated by
  `applyVoiceSetting`), and **the debug journal and the weekly report stay German**
  on purpose. Keep their labels out of the packs.
- Unnamed scores are stored **empty**; the placeholder is rendered per reader.
- Layout: FR/ES/PT run 15–30 % longer. Measure the top bar at
  320/360/375/390/414 px, assert on *element* geometry (the page-level check is
  blind here), and measure the three-tab score row at **390 px, not just 320**.
  Adding a language: recipe in the doc (`build-artifact.mjs` module order matters).

### Voice Mode → `docs/voice-mode.md`

- `parseVoiceCommand` and `pickVoiceAlternative` are **pure** (no DOM, no browser
  globals). The recogniser wrapper fails soft; voice commands call the same
  internals a tap does.
- An **explicit verb always wins**; the sound-alike rule for "Dame" (Kölner
  Phonetik) is deliberately narrow and checked last, because a false yes silently
  turns a dot into a queen. Chrome re-finalises utterances: `dedupeReplayCells` /
  `isRefinaliseExtension` exist for that — never strip a shared prefix off a
  transcript, re-parse the whole.
- `voiceLocal` (on-device recognition + phrase hints) is **on by default** (it beat
  the online recogniser in the owner's own test) and **every failure falls back by
  itself** to the online one: not offered, pack not installable, a download longer
  than `installTimeoutMs`, or an error before anything was heard. **Phrase hints only
  ever go with on-device recognition** (the online engine rejects them, which would kill
  the mic) and every fall-back clears them. Keep it that way —
  a default that can break the microphone is not acceptable. The tests pin the
  wiring (`voice-local.mjs`, logic + browser); whether it hears better needs a microphone.

### UI notes: tutorial, visual language, hint data, QR → `docs/ui-notes.md`

- The tutorial runs on the **real** board and advances from board **state**, not tap
  counts; it scores nothing, and starting it must stop the intro (`intro.stop()`).
- Icons are line SVGs (`decorateIcons()`, after `data-i18n`, before the
  hint/check decoration). `PALETTE` and `COLOR_KEY_TO_HEX` stay in step. Keep the
  price badge *inside* its button's box.
- `computeHint` returns structured data (`kind`, `technique`, cells…); the UI never
  branches on a translated title. The QR code is a fixed inline `<svg>`
  (`tools/generate-qr.mjs`, decoded back by `qr-code.mjs`) — regenerate it if the
  site URL ever changes.
- **The win card is a flex column with a height cap in which only the score list may
  shrink** (`.win-card > * { flex-shrink: 0 }`; `.score-panel` is `display: contents`
  there). Anything that is allowed to shrink gets squeezed under its neighbour once
  the card hits its cap. `tests/browser/win-card-layout.mjs` guards it; details in
  `docs/leaderboard.md` ("List length is a layout question").

### Highscores and the leaderboard → `docs/leaderboard.md`

- **Score = `seconds + 3N·hints + N·checks`.** `computeScore` / `hintPenalty` /
  `checkPenalty` (`js/highscores.js`) and `queens_score()` / `queens_hint_penalty()`
  / `queens_check_penalty()` (`docs/leaderboard-setup.sql`) must stay identical.
  Raw components are stored so weights can move; the local list **re-derives** the
  score on read. Mistakes are counted but carry **no** penalty.
- **"Prüfen" is on-demand and paid, never a live lamp** (owner's call — don't bring
  it back): once per board state, charged only in `runCheck()`.
  **Zurücksetzen must not call `startTimer()`** (it would launder the clock and the
  hint surcharge). Add penalties in `renderTime`, **never in `currentElapsed()`**;
  fire the cost animation from the branch that bumps `hintsUsed`, not from the click.
- **Ties never overtake**, in four places that must agree: `top_scores` ordering,
  `saveLocalScore` / `previewRank`, `submit_score`'s rank, and `matchOwnEntry`
  (which ignores the rank and matches values).
- **Rank players, not entries** (`player_rank`; the key is a *pair*, never a text
  prefix; anonymous rows are identified by `submission_id`); the list shows a
  dynamic **per-player cap** — display only, nothing is deleted, and it says so
  (`score.capNote`); from **100 submissions** in a bucket
  (`queens_best_only_from()`, whole bucket, both tabs) it is **one row per
  player**. A typed placeholder ("Anonym", …) is stored empty on both sides
  (`sanitizeName` / `queens_clean_name`, kept in step by `placeholder-names.mjs`)
  — anonymous rows are never merged. In a global list a named player's name
  opens the **player card** (`player_stats`, `stripLayout`; last played as a
  *day* only, never a time) and `top_scores().games` drives the "×N" badge.
  Two thresholds for two units (`MIN_GLOBAL_FOR_PERCENTILE` vs
  `…_PLAYERS_…`).
- Relative feedback uses a second store (`queens-clone-solves`); reconcile it with
  the top list only through `mergeSolveSamples` — **never concatenate**. Time-based
  surfaces (entry age, 30-day window, 90-day period tab) are conditional and hide
  themselves where they would say nothing; undated solves are permanent.
- **Every SQL change is optional at runtime** (the game must work against an
  un-migrated server): reads fail soft to `null`, `fetchTopScores` sends `p_since`
  only when set, `submitScore` sends `p_checks` only when > 0, and it distinguishes
  **refused** (4xx, server's reason) from **unreachable** (retry). A server check
  that rejects real play is a bug, not security. Leaderboard names are rendered
  with `textContent`, never `innerHTML`. The online layer is best-effort — it
  can't be cheat-proof; say so.

### Weekly report and play counters → `docs/weekly-report.md`

- The report goes to a **separate PRIVATE repo, never this one**; the workflow
  fails when `REPORT_REPO` / the token is missing or the destination is not
  provably private (`.github/scripts/report-target.js` — *not knowing counts as
  not private*, and it runs twice, before the write too). Only the newest report
  stays open (`close-older-reports.js`, after `issues.create`; the state lookup
  must keep `state: 'all'`).
- The report is **deterministic** (UTC, hand-written formatters, no `Intl`), keeps
  its state in the last issue's comment marker, reads the table as `service_role`
  (key only in the repo secret), and always says what its numbers are (devices per
  day, never "users").
- Play counters (`js/stats.js`, `bump_stat`) are **never mixed with the
  leaderboard's numbers** and carry **no identifier** — the moment a ping does, it
  is tracking. Test traffic tags itself (`navigator.webdriver` → `test`, checked
  before the hostname; unknown environments fail closed to `dev`).

### Rolling the SQL out → `docs/sql-rollout.md`

- `.github/workflows/deploy-sql.yml` applies `docs/leaderboard-setup.sql` on every
  push to `main` that touches it. That is safe only because the file is
  **repeatable** (`create or replace` / `if not exists`, no one-shot migrations,
  no `drop table`) — keep new sections repeatable. It runs in one transaction, with
  a rollback probe first, and its check afterwards reads, never writes. Setup is the
  `SUPABASE_DB_URL` secret (**session pooler**); the doc has the details.

## Git / workflow

- Default branch is **`main`**. Do feature work on a branch and open a PR;
  don't commit straight to `main` unless asked.
- Commit only when the change is verified. Keep commit subjects imperative and
  scoped to one change.
- Deployment: `.github/workflows/deploy.yml` publishes to GitHub Pages on push
  to `main` (or `master`). It's a static upload of the repo root — no build.
- `.github/workflows/weekly-report.yml` runs every Monday 06:00 UTC and files
  the activity report as an issue in a separate private repo (see above). It
  needs the `SUPABASE_SERVICE_KEY` and `REPORT_GITHUB_TOKEN` secrets and the
  `REPORT_REPO` variable; `workflow_dispatch` with `dry_run` only checks that a
  report can be built (no text is logged, nothing posted, window not advanced). GitHub disables
  scheduled workflows after 60 days without repository activity — if the mail
  stops, check that first.
- `main` has a **branch protection rule**: PRs need the `logic-tests` status
  check (`.github/workflows/ci.yml`, runs `tests/logic/`) to pass, and the PR
  branch must be **up to date with `main`** before the merge button unlocks.
  If GitHub reports the branch as out-of-date, merge/update from `main` first
  (e.g. `git fetch origin main && git merge origin/main`, then push) — don't
  assume a green CI run on an older base is enough to merge.
- **Don't push follow-up commits onto a branch whose PR is already merged.** A
  merged PR is finished — it won't pick up new commits, so they strand on the
  branch, off `main`, looking "pushed" but never shipping (nothing is lost; it's
  just invisible until noticed). Before pushing follow-up work to a branch that
  already had a PR, confirm the PR is still open (e.g. `gh pr view` / a
  `list_pull_requests` check). If it merged, start the follow-up on a fresh
  branch cut from the latest `main` and open a new PR — carry any not-yet-merged
  commits over by rebasing them onto the new base, don't stack them on the
  merged history.
