# Highscores and the leaderboard

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._ The server side is `docs/leaderboard-setup.sql`; how it is rolled out is `docs/sql-rollout.md`.

### Highscores / leaderboard

Score = effective time in seconds: `seconds + 3N·hints + N·checks` (lower is
better, `N` = board size), bucketed per `(size, difficulty)`. **`computeScore` /
`hintPenalty` / `checkPenalty` in `js/highscores.js` and `queens_score()` /
`queens_hint_penalty()` / `queens_check_penalty()` in
`docs/leaderboard-setup.sql` must stay identical** — if you retune a penalty,
change both. Raw components are stored (not just the final score) so weights
can move without a data migration.

**Both aids are priced per row** (since 2026-09): a hint `HINT_PENALTY_PER_ROW`
= 3 s per row (15 s on 5×5, 24 s on 8×8, 30 s on 10×10 — the old flat price —
42 s on 14×14), a check `CHECK_PENALTY_PER_ROW` = 1 s per row. Measured on the
live list before the change (hard medians: 5×5 ~9 s, 8×8 ~14 s, 12×12 ~70 s),
a flat 30 s hint more than tripled a small-board solve and was noise on a big
one. So a hint is always worth three checks. The section 3 backfill re-prices
every stored row with hints (cheaper below 10×10, dearer above); the local list
re-derives on read anyway, and the solve history keeps its old bare scores (the
same accepted wrinkle as the mistake retune below). `computeScore` needs the
`size` for any aid to cost anything — a size-less call prices both at 0 — and
the size-less three-argument `queens_score` was **dropped** for the same reason.

**"Prüfen" is on-demand only, and paid.** There was an opt-in **live lamp**
that re-ran the check after every pause; it was **removed on purpose** (owner's
call): a verdict after every move turns the game into guess-and-check, and no
per-verdict price made that fair. Don't bring it back as a setting. Rules, all in
`main.js`, guarded by `tests/browser/check-cost.mjs`:
- `runCheck()` (button and voice "Prüfen") is the one place a verdict becomes
  visible, so it is where `chargeCheck()` runs. `updateBoard()` clears the
  verdict on every move — it is about the board it was asked for.
- **Once per board state** (`seenChecks`, keyed by `boardStateKey()` — queens and
  manual dots), like `seenHints`: re-checking an unchanged board, or undoing back
  to a checked one, is free. An untouched board and a won one are free as well.
- `checksUsed`/`seenChecks` reset in `startTimer()` only — **not** on
  Zurücksetzen, for the same reason the clock doesn't.
- Both buttons wear their price (`decorateHintButton` / `decorateCheckButton`
  create the tag, `updateCostLabels()` fills both per board since the price
  follows N), the pill flies off the charging button (`flyCost`), and
  `displayedTime()` adds `hintSeconds()` + `checkSeconds()`. `win.breakdown` /
  `score.rowTitle` take `checks` + `checkPenalty` and name the check surcharge
  only when `checks > 0`.
- Server: a `checks` column (default 0 — exactly right for older rows, when
  checking was free) and an **eighth `submit_score` overload** with `p_checks`.
  `submitScore` sends `p_checks` **only when > 0**, so a check-free solve stays
  the seven-argument call and works against an un-migrated database. Not a
  default on the seven-argument function: PostgREST would then find two
  candidates for a seven-name call. The local entry stores `checks`, and
  `normalizeEntry` prices both aids from the bucket key's size.

**Mistakes are counted and displayed but carry no penalty** (they cost 15 s
each until 2026-09). The surcharge charged twice for one slip: a wrong queen
already costs the time it takes to notice and undo it, and on a phone a mis-tap
is a thumb's width away — so the penalty was taxing the input surface, not the
reasoning. `mistakes` still rides along everywhere (counter in `main.js`, the
`mistakes` column, `p_mistakes`, the per-row breakdown); only its weight is
gone. (Its three-parameter `queens_score` signature was kept at the time; it
has since been replaced by the five-parameter form, see above.)

**The surcharge is visible while you play, not only afterwards.** Three surfaces
carry it and all three read `hintPenalty(N)`, never a literal:
- The hint button's own label (`decorateHintButton`) — `💡 Hinweis (+24 s)` on 8×8, plus
  a `title` saying a *repeat* of the same hint is free. Appended from JS rather
  than written into `index.html` because `data-i18n` sets `textContent` and would
  delete a child element at boot; that is why the decoration is called from
  inside `applyTranslations` rather than next to it.
- A `+24 s` pill (`flyHintCost` → `flyCost`, `#cost-fly`) rising off the button, and a pulse
  on the timer chip at the same moment so the clock's jump reads as a consequence
  instead of a glitch. `position: fixed`, placed from the button's live rect and
  animated with the Web Animations API, so the `.actions` row — which wraps in
  portrait and becomes a fixed-width column in landscape — never has to make room
  for it.
- **The clock itself shows the effective time** (`displayedTime`), because that
  is the figure the solve is ranked on; `stopTimer` renders once more as it
  freezes, so the last reading *is* the result.

Two traps, both guarded by `tests/browser/hint-cost.mjs`:
- **Add the penalty in `renderTime`, never in `currentElapsed()`.** The raw
  elapsed time feeds the stored `seconds` and the debug journal, and
  `score = seconds + 3N·hints` would then charge the surcharge twice. Exactly the
  mistake-penalty trap one level down.
- **Fire the animation from the branch that bumps `hintsUsed`, not from the
  click.** Only *unique* deductions count (`seenHints`), so a re-opened hint is
  free — a pill flying there would promise a charge the score doesn't make.

Because the clock now shows the effective time, `win.breakdown` and
`score.rowTitle` say **"Spielzeit"** rather than "Zeit" and spell the surcharge
out (`· 3 Tipps (+1:12)` on 8×8); an unqualified "Zeit" next to the big effective number
would look like the game had quietly refunded the hints.

That retune is where "raw components, not just the score" paid off, and both
stores that hold them re-derive rather than trust:
- **Local top list**: `normalizeEntry` now *always* recomputes `score` from
  `seconds`/`hints` on read, so a stored score is derived state. Old entries
  migrate silently on the next read and can't sit in the same list under an
  older formula. (This is why a test can no longer state a score independently
  of its components.)
- **Supabase**: a repeatable `update public.scores set score =
  queens_score(...)` in section 3 of `docs/leaderboard-setup.sql` backfills
  every existing row — `is distinct from`, so a re-run is a no-op. Until the
  owner re-runs the file the server keeps the old formula and the global list
  sits 15 s per mistake above the local one; nothing breaks.
- **The solve history cannot be repaired**: it stores bare scores with no
  components, so pre-2026-09 entries keep their inflated value forever. Same
  category as the undated entries — a permanent wrinkle, not a migration step.
  Two consequences, both accepted: a fresh solve compares slightly favourably
  against those old ones, and `mergeSolveSamples` can double-count a solve whose
  top-list copy recomputed to a different value than its history copy.
**Clearing the board does not start a new attempt.** `startTimer()` is the
*new board* entry point — it zeroes the clock, `hintsUsed`, `seenHints` and
`mistakes` — and **Zurücksetzen must not call it** (`doResetBoard` in `main.js`,
shared by the button and the voice command). It used to, which made the button a
highscore cheat: play a board almost to the end, memorise where the queens sit,
reset, and replay the solution against a clock starting at 0:00 (it laundered the
hint surcharge the same way). The LinkedIn original keeps its clock running too;
budgeting your own time is part of the game. A reset therefore clears only the
board — same puzzle, same attempt, running clock, and the journal stays (the
regions didn't change, so its coordinates still refer to this board).
`tests/browser/reset-timer.mjs` guards it, because the fix is a *subtraction*
and nothing else would notice a refactor routing reset back through
`startTimer()`.

Counters live in `main.js`: `hintsUsed` bumps in `showHint` but only for
**unique** deductions — a `seenHints` set of hint signatures (`hintSignature`)
dedupes, so re-requesting the same hint (shown, dismissed unapplied, asked
again on an unchanged board) doesn't penalise the score twice; `mistakes` bumps
in the tap handler when a queen lands off `currentSolution`; both (and
`seenHints`) reset in `startTimer`. `onWin` is guarded by `winHandled` (fires once per solve) and a
`pendingWin` is committed to the local list on submit or when the board is left
(`flushPendingWin`). A global submit **auto-retries transient failures** with
backoff (`submitScore` → `rpcWithRetry` in `leaderboard.js`: up to 4 tries; a
4xx is treated as permanent and not retried) and, if those are exhausted, the
win button becomes a manual *"Erneut versuchen"* instead of a dead end — one
network blip must not lose a hard-won result. If Debug mode is on when that
failure message shows, `main.js`'s `copySubmitFailureDebug` copies the full
debug state plus `submitScore`'s per-attempt diagnostics (HTTP status /
retriable / error text) to the clipboard **immediately** — no confirmation, no
extra button — so a report of *why* the global leaderboard was unreachable
(client-side vs. the provider) doesn't depend on reproducing the failure later.
Submitting the **same** solve to
the global board twice is prevented by `pendingWin.submittedGlobal`, which
latches true only on a confirmed insert (submit_score has no server-side
idempotency key, so this client latch is the guard). The online layer is
best-effort abuse-protected server-side (plausibility + rate-limit); it can't be
truly cheat-proof since the client reports its own time — say so, don't
oversell it. Untrusted leaderboard names
are always rendered with `textContent`, never `innerHTML`.

**A server check that rejects real play is a bug, not security.** `queens_min_seconds`
used to be `greatest(3, p_size)` and refused genuine fast solves (a 6×6 in 5 s) with
`implausible time` / HTTP 400. Since the client reports its own time, that floor
never stopped anyone who wanted to cheat — it only cost functionality, so it is now
a flat `1`. Keep new server-side validation on the same side of that trade, and
remember any change to `docs/leaderboard-setup.sql` needs the project owner to
re-run it in Supabase (the file is repeatable; the `MIGRATION` block at its end
lists what changed).

`submitScore` distinguishes **refused** from **unreachable**: a permanent 4xx comes
back as `{ rejected: true, reason }` with the server's own message extracted by
`serverReason`, and `main.js`'s `rejectionCopy` maps it to German and decides
whether a retry could ever help (only `rate limited` can). Before that split, a
rejection was reported as "Global nicht erreichbar", which sent the player hunting
for a network fault that didn't exist and offered a retry that could not work.

**Relative feedback (beyond the absolute placement).** The local top list discards
everything past `MAX_LOCAL_ENTRIES`, so it cannot answer "how does this solve compare to
all my others?" — a second, tiny store does: `queens-clone-solves`, one flat
array per bucket of `[score, timestamp]` pairs (no names; see "Time in the score
data" for the undated legacy form), capped at
`MAX_SOLVE_HISTORY` with the oldest falling off. `recordSolve` is called from
`commitPendingWin` — the single funnel every finished game passes through, and
already guarded by `pendingWin.saved`, so a solve is counted exactly once. The
two feedback surfaces are **not alternatives**; they differ in what data they
have and when:
- **Win card** (`#win-personal`, `renderPersonalFeedback` in `main.js`) — the
  *personal* comparison, computed by `getPersonalStats` in `onWin` **before**
  `recordSolve` adds this solve, so "deiner N bisherigen Partien" means the ones
  before it. Available instantly, offline, without a name or a submit.
- **Submit status line** — the *global* comparison, which only exists once
  `submit_score` has answered with `{ rank, total }` (`globalPercentile`).

Both suppress the percentage when the sample is too small to mean anything
(`MIN_SOLVES_FOR_PERCENTILE`, `MIN_GLOBAL_FOR_PERCENTILE`) and fall back to the
plain placement; `percentileBetter` counts a tie as half and never rounds to a
flat 0/100 unless the score really beat none/all.

`seedSolveHistory()` runs once at boot and backfills each bucket's history from
that bucket's top list. Devices that played before the history existed would
otherwise compare a fresh solve against nothing — the card claiming "von 2
Partien" directly above ten older entries. It **tops up** a partly filled history
too, not just an empty one: a device that recorded a handful of solves before
this backfill shipped would otherwise compare against those few forever (the
observed symptom: "besser als 100 % deiner 7 Partien · Platz 1 von 8" printed
directly above a sixteen-row list with a better time at the top — `bestScore`
already read both stores, `rank`/`total`/`percentile` only the history).

What makes topping up safe is `mergeSolveSamples(history, topScores)`, pure and
the only place that reconciles the two stores: **never concatenate them.** Every
solve since the history existed is in *both*, so concatenating double-counts it;
each also holds what the other lost (the top list remembers pre-history solves,
the history remembers solves that fell off the list's cap — that's how a 280
survives with nothing near it in the list, from when the cap was still 10). The
merge is a multiset union — per score value `max(count in history, count in top
list)` — and backfilled scores go to the *front*, where the history cap evicts
first, so real recorded solves are never displaced. That makes a re-run a no-op,
which is why no migration flag exists; keep it that way.

Known and accepted: the recovered scores are the player's *best* ones, not a fair
sample, so a percentile against a freshly backfilled bucket understates the new
solve (real solves dilute it); anything evicted while the list still held 10 is
gone, so the reported count is a lower bound on games actually played; and two
distinct solves with an identical score, one in each store, collapse into one.

The global tab marks the player's own row with the same `.me` highlight the local
list uses, but only **after** a submit — before that the solve genuinely isn't on
the board, so nothing is highlighted and `noteGlobalNotSubmitted` borrows the
(collapsed-while-empty) submit status line to say so rather than growing the
card. The row is found by `matchOwnEntry`, **not** by indexing with the server's
rank — see "One tie rule everywhere" below for why that indexing was wrong.

### One tie rule everywhere: matching doesn't overtake

Four places decide where an equally good result lands, and they must agree —
they didn't, and the visible symptom was the green "that's you" outline sitting
one row **above** the entry that had just been submitted:

- `top_scores` orders `score asc, seconds asc, created_at asc`, so among
  identical values the newest — the one just inserted — is **last**.
- `saveLocalScore` pushes the new entry and sorts with a *stable* sort, so an
  exact tie also stays last. `previewRank` now mirrors that (it counts an
  existing entry as ahead on `e.seconds <= seconds`); before, it put the fresh
  row *first* among ties and the list visibly re-sorted itself on save.
- `submit_score` used to count only strictly better rows, ranking a tie in the
  new entry's favour — the returned rank then pointed at the FIRST row of the
  tied run while the list had ours at the end. It now counts rows that sort
  before the new one under the same four-part ordering (`(score, seconds,
  created_at, id) < …`), so rank and list position agree exactly — as long as the per-player cap
  doesn't hide rows ahead of it (see "The per-player cap on the list").
- `matchOwnEntry` therefore ignores the rank entirely and picks, among
  value-identical rows, the one with the newest `at` (or the last position when
  the server sends no `created_at`). That rule holds on an un-migrated database
  too, which is why the client doesn't depend on the SQL change above.

The one deliberate exception is `getPersonalStats`'s `rank`: it ranks a fresh
solve among the player's own past ones with no list underneath it to contradict,
so a tie there stays in the new solve's favour. `percentileBetter` is unrelated
again — a tie counts as half a win there, the standard percentile convention.

Debug mode adds the whole scoring picture to the debug export
(`buildResultDebug` → `info.result`): score components and formula, the
`getPersonalStats` snapshot the card was rendered from (kept on
`pendingWin.personal`), the raw history + top-list scores behind it, and the global
rank/total. Board state alone can't explain a percentile, which is what made the
empty-history bug undiagnosable from an export. The win card carries its own
copy button (`#win-debug-row`, debug-only) because the interesting moment is the
one right after a solve.

### Ranking players, not entries (the crowd that isn't there)

`scores` holds one row per submitted game, so the list length measures
*submissions*, not people. Measured on the live board (8×8 hard, September 2026):
**83 entries, three names** — one of them held 34 of the first 50 places, and the
single newcomer in the bucket landed on "Platz 28 von 83" while genuinely being
third of three. That number describes a field of 83 people that does not exist,
and it is the one thing on the screen that actively discourages a fourth player
from submitting at all.

`player_rank` (section 5c of `docs/leaderboard-setup.sql`) answers the other
question — *which player am I?* — and `main.js`'s `submitPlacementCopy` renders
it. It counts over **all** rows; the list itself is capped separately, see "The
per-player cap on the list" below.

Four things hold it together:

- **The player key is a pair, not a string**: an anonymity flag plus a text
  (`false` + normalised name, or `true` + row id). Empty names must not merge —
  otherwise every anonymous submission on earth is one entry — but encoding that
  as a text prefix (`'row:' || id`) put the two namespaces in one space that
  users can type into: a player calling themselves `row:17` merged with anonymous
  row 17, which cost a player from `total` and handed that anonymous player's
  best time to the named one. **A text space shared with user input cannot be
  safely partitioned; two columns can.** The name itself is still not owned —
  typing someone else's merges you into them — and that is the accepted price of
  having no persistent device id. `client_key` cannot serve here: it is
  `md5(IP || current_date)`, so it rotates daily and is shared behind NAT.
- **An anonymous submitter is identified by `submission_id`, not by their
  values.** A named player is found by name; an empty name is deliberately not an
  identity, so there is no key to look one up under. Matching "the newest
  anonymous row with this score" loses to plain timing — a second anonymous
  client submitting the same value in the gap between `submit_score` and
  `player_rank` hands the first one the other row's rank. The id already exists
  as `submit_score`'s idempotency key, so it rides along. The heuristic survives
  only for a client that submitted without one (the six-argument `submit_score`)
  and for historical rows.
- **The same tie rule as everywhere else.** The rank counts best-rows that sort
  before ours under the full `(score, seconds, created_at, id)` ordering, exactly
  as `submit_score` and `top_scores` do. Matching doesn't overtake, and two
  players with an identical best get *different* places rather than both getting
  second. An earlier draft counted equal values and subtracted one for ourselves;
  it left rank 1 unoccupied whenever two players tied.
- **Two thresholds, because there are two units.** `MIN_GLOBAL_FOR_PERCENTILE`
  (20) counts entries; a player-level percentage needs
  `MIN_GLOBAL_PLAYERS_FOR_PERCENTILE` (5), which is why `globalPercentile` takes
  the minimum as an argument. Reusing the entry threshold would switch the
  percentage off everywhere, since a bucket has far fewer players than rows — and
  it would fail *silently*, which is the whole reason the constant is separate.
- **`is_best` is what keeps the sentence honest.** A submit slower than the
  player's own best still lands in the table, but the rank then belongs to an
  older, faster row of theirs. The copy says so (`submit.donePlayersNotBest`)
  rather than crediting this solve with a placement it didn't earn and sending
  the player hunting for it in the list. Absent `is_best` reads as *true*: never
  claim "not your best" without the server saying it.

The call happens **only after a confirmed submit** — the server counts the
caller's own row, so without it the field is one player short. Everything fails
soft to `null` (an un-migrated database has no `player_rank` and answers 404),
and the status line then prints the entry-based sentence it always did. That
fallback is load-bearing, not a nicety: it is the only thing between a malformed
row and a placement shown to a player that nothing supports. **Every browser test
that lets a submit succeed must stub `player_rank`** — `win-feedback.mjs` and
`leaderboard-retry.mjs` both do, and without it they talk to the live project.

The Bestenliste modal marks the player's own best row too (`bestOwnRowIndex`),
matched on the remembered nickname with the same normalisation the server uses.
It previously marked nothing at all, which with one enthusiast holding 34 of 50
places meant "count the rows to find yourself". An empty nickname marks nothing:
an anonymous row belongs to nobody in particular.

#### The per-player cap on the list

`player_rank` fixed the sentence; the **list** still let one enthusiast fill it.
`top_scores` (section 5 of the SQL) now shows each player at most

    per_player = ceil(p_limit / players in the slice), at least 1

of their best rows — 17 each for three players on 50 places, 5 for ten, one row
each from 50 players up. The alternatives were weighed and rejected for opposite
reasons: **one row per player** is the honest endpoint but would take 20 of 22
buckets down to 1–3 rows and empty the board; a **fixed cap** (3, 10, …) is
right for exactly one population size and wrong for every other. The dynamic
cap is the fixed-cap idea with the number derived instead of chosen, so the
list stays full while few play and converges on "one row per player" by itself
as more do — nobody ever re-tunes it.

What holds it together:

- **Display only.** Nothing is deleted. `submit_score`'s entry rank, `player_rank`
  and the player's own local list all still see every row. That is also why the
  win card's highlight can find nothing: a fresh solve outside the player's best
  `per_player` isn't on the capped board — and `is_best = false` already makes
  the status line say "not your best", so the two agree.
- **Same player key as `player_rank`** — the `(anon, pkey)` pair, anonymous rows
  each their own player, so they are never merged and never capped. Change the
  key in one function and it must change in the other.
- **Counted over the slice it shows.** The p_since window gets its own cap from
  the players inside it, so the period tab isn't throttled by people who only
  played last year.
- **Derived from `p_limit`**, not a second constant: the client's
  `TOP_SCORES_LIMIT` (50) is the number of places being shared out.
- **It says so.** The server returns `per_player` and `hidden` (rows the cap held
  back) on every row; `fetchTopScores` lifts them onto the returned array as
  `list.perPlayer` / `list.hidden`, and `renderScoreList` appends one muted line
  (`score.capNote`) after the rows when `hidden > 0`. Without it a regular sees
  half their entries vanish and reasonably assumes they were lost. The note sits
  *after* the rows and inside the scrolling list, so row indices, the highlight
  and the card's height are untouched. An un-migrated server sends neither
  column and reads as "no cap" — `perPlayer` null, never 0.
- **Rank ≠ list position once the cap bites**, by design: a player's hidden
  rows still count for `submit_score`'s rank. `tests/sql/rank-order.sql`'s
  equality holds only because nobody in it exceeds the cap (it says so), and the
  client never indexed the list by rank anyway — `matchOwnEntry` matches values.

#### Mature buckets: one row per player (from 100 submissions)

The dynamic cap is for the start-up phase, when a few names should still fill a
list. Once a bucket (size × difficulty) holds **100 submissions** —
`queens_best_only_from()`, section 5a — it is mature and the list shows **only
each player's best row** (`per_player = 1`), so list position and
`player_rank` coincide. Owner's call (December 2026), taken knowing that
same-named people among the early players merge into one; the measured state
then: 8×8 hard 109 rows from 3 names (shrinks to 3 rows), 8×8 medium 99 rows
from 17 names, every other bucket well below.

- **Counted over the whole bucket**, not the `p_since` window: the threshold
  describes how mature the ranking is, and the period tab of a mature bucket
  should not follow different rules from its all-time tab.
- **Anonymous rows stay excluded from merging** — an empty name is not an
  identity (see the player key above), so each anonymous row still shows on
  its own. The known gap: someone who plays a lot *without* a name can still
  take several places. On the live data that is one row in total, so it is
  noted, not engineered around.
- **A typed placeholder is no name.** "Anonym", "Anonymous", … (every pack's
  `score.anonymous` plus accent-less spellings) are stored empty by
  `sanitizeName` on the client and `queens_clean_name()` (section 3b) on the
  server, which every `submit_score` overload now calls — otherwise everybody
  typing "Anonym" would merge into one named player and show a single row.
  `tests/logic/placeholder-names.mjs` keeps the packs, `PLACEHOLDER_NAMES` and
  the SQL list in step.
- The note under the list reads "only each player's best entry" whenever
  `per_player` is 1 (`score.capNote`), whichever rule produced it.

`tests/sql/top-scores-cap.sql` pins the arithmetic against a real Postgres (the
measured 34/5/2 shape, case-variant names as one player, anonymous rows uncapped,
60 players → one each, a lone player uncapped, the window's own cap, the shown
rows being each player's best, nothing deleted, the 99 → 100 maturity switch on
both tabs, `queens_clean_name`) and was checked to fail with the
cap removed. `tests/logic/leaderboard-period.mjs` covers the metadata lift, and
`tests/browser/leaderboard-cap.mjs` the note — present when the cap bit, absent
otherwise, after the rows, and fitting 320 px in fr/ru/pt.

### The player card (tap on a name) and the "×N" badge

Since a mature list shows one row per player, a regular's 60 games look exactly
like a newcomer's one. Two surfaces give that effort back (owner's call,
December 2026, after a clickable preview with the live 8×8 medium data):

- **The badge.** `top_scores` returns `games` per row — the player's rows in the
  shown slice (the `p_since` window counts its own); `fetchTopScores` lifts it to
  `row.games`, and `renderScoreList` puts "×N" after the name when it is above 1.
  An anonymous row is its own player and always has 1, so it never gets one. In a
  badge row the name stops growing and keeps at least `2.5em`; the age may shorten
  with an ellipsis instead — on a 320px phone in ru/fr the age alone would
  otherwise squeeze the name to 0 px (found by `player-card.mjs`).
- **The card.** In a GLOBAL list (Bestenliste modal, win card's global tab;
  `renderScoreList(..., { size, difficulty })`) a named row's name is a button;
  it opens `#player-overlay` (a bottom sheet on phones, above both lists) filled
  from `player_stats` (SQL section 5d) via `fetchPlayerStats`. Three tiles —
  games here (and in total), best, typical time — the **time strip**, and a foot
  line "last played … · plays on N boards".
- **Typical = median**, not mean: the live data has bests of 4–6 s next to
  medians of 14–25 s and single 4-minute outliers; a mean would describe nobody.
- **The time strip** (`stripLayout` in `js/highscores.js`, pure): one dot per
  game on a time axis, faster left, the best one green, the median a dashed line.
  The axis ends at a round number past 1.25 × the 90th percentile (at least 20 s),
  not at the slowest game — one outlier would squash the rest into a corner.
  Games past the axis sit hollow at the right edge and are counted ("+2 slower").
  Overlapping dots take up to five lanes. Shown from `STRIP_MIN_GAMES` (3) games;
  below that the card says how many games there are and the typical tile reads
  "from 3 games". **Past 500 games** the strip holds only the latest 500 while
  the tiles cover all of them, so the strip uses its own markers: green only for
  a dot that equals the all-time best (`stripLayout(scores, { best })`), the
  dashed line at the sample's median (`medianOf`, the same lower-middle rule as
  `percentile_disc`), and a caption "the last 500 games" (`player.stripRecent`).
  Found by the Codex review on PR #94. A **best-time staircase** was in the preview too and was dropped
  in favour of the strip.
- **Privacy is a design input, not an afterthought.** `player_stats` sends the
  last played *day* (a `date`, never a time of day — that would tell when someone
  plays), no first date, nothing per game but the score, and at most the last 500
  scores. Only named players: an empty name is not even sent. Names are not owned
  (typing "Tom" adds to Tom's card) — the same accepted price as the merge itself,
  which is why the card shows aggregates only.
- **Fails soft like every read**: an un-migrated server (404), an unknown name or
  a network error ends in one line in the card (`player.unreachable`); a stale
  answer (another name tapped, card closed) is dropped by a request counter.
  Escape closes the card first and leaves the list behind it open.

Tests: `tests/sql/player-stats.sql` (the numbers, the date-only rule, nobody
behind an empty name, `games` in the window), `tests/logic/player-stats.mjs`
(strip layout, the network layer), `tests/browser/player-card.mjs` (button vs
plain text, badge, card contents, the three ways to close, few games, 404, 320px
in fr/ru/pt/es).

### Time in the score data (entry age, rolling windows)

Both stores now carry *when* a solve happened, and the three surfaces built on
that are deliberately **conditional** — each one hides itself where it would say
nothing:

- **Entry age per row** (`renderScoreList` → `entryTime` / `ageParts` +
  `score.age`). The local list has always stored an ISO `date`; `top_scores` now
  returns `created_at` too. The unit travels as an Intl kind (`'day'`, `'month'`,
  …) and each pack turns it into words via `Intl.RelativeTimeFormat`
  (`numeric: 'auto'`, so -1 day reads "gestern"), exactly like `hint.js` passing
  unit *kinds* rather than nouns. A row with no timestamp — an un-migrated
  server, or the not-yet-saved preview row on the win card — simply shows none.
- **The personal window** (`getPersonalStats(...).recent`, `RECENT_WINDOW_DAYS`
  = 30): the same comparison over current form, rendered as a third
  `.win-personal` line. Dropped when the window holds fewer than
  `MIN_RECENT_SOLVES` dated solves, and — just as important — when it covers the
  *whole* history, where it would only reword the all-time line.
- **The global period tab** (`PERIOD_DAYS` = 90, `MIN_PERIOD_ENTRIES` = 5, in
  `main.js`): a third tab in the Bestenliste modal only. `score_counts` answers
  `{ total, recent }` per bucket and `periodOffered` gates the tab on
  `recent >= MIN_PERIOD_ENTRIES && recent < total` — the same two-sided rule.
  This matters because the bucket space is already thin: 22 buckets over ~240
  global entries, so an unconditional month tab would be empty nearly everywhere.

Rolling windows, not calendar months: a calendar month is empty on the 1st and
full on the 28th, so the identical solve would read completely differently
depending on the date. Both lengths are one constant each.

**Undated solves are permanent, not a migration step.** A history entry is
`[score, at]` or a bare `score`; the bare form is what the pre-dating build wrote
and what a top-list entry without a usable date backfills to. Time-scoped figures
count dated solves only, all-time figures count every solve (an undated solve did
happen). `seedSolveHistory` passes top-list *entries* rather than scores into
`mergeSolveSamples` precisely so the backfill keeps their `date` — that is what
lets a device that just updated answer "the last 30 days" at all.

**The SQL migration is optional at runtime, and that is load-bearing.**
`top_scores` had to be dropped and recreated (its return columns changed), and
`score_counts` is new — so until the project owner re-runs
`docs/leaderboard-setup.sql`, the deployed site talks to a server that has
neither. Both paths fail soft: no `created_at` → no age shown; `score_counts`
404 → the period tab never appears. `fetchTopScores` therefore sends `p_since`
**only when set**, so the plain all-time call stays byte-for-byte the pre-feature
one and keeps resolving against the old three-argument function. Keep it that way
— an unconditional parameter would 404 the global tab on every un-migrated
database.

**List length is a layout question, not a data one.** Both lists hold up to 50
(`MAX_LOCAL_ENTRIES`, `TOP_SCORES_LIMIT` — `top_scores` clamps `p_limit` to 100
server-side, so 50 needs no SQL change, and the bucket index covers the ORDER BY,
making 50 rows the same scan as 10). What makes that safe is `.score-list`'s
`overflow-y: auto` plus a **height cap on `.win-card`**: the card is anchored at
the bottom and its fixed parts alone are ~390 px, so before the cap it covered
the top bar on a short phone even with ten rows. The card is a flex column, the
list is the **only** part allowed to shrink, so growing the cap changes the
card's height by nothing — measured 729 px at 25, 50 and 100 rows on a 844 px
viewport. "Only" is enforced, not assumed: `.win-card > * { flex-shrink: 0 }`,
because in a flex column every item that *can* shrink does so in proportion to
its size once the card hits its cap — and `.win-submit-status`, whose explicit
`min-height: 1.1em` replaces the content-based `auto`, could. A two-line
sentence ("… deine beste hält Platz 1 von 1 Spieler.") was squeezed into a
one-line box and its second line painted under the "Neues Spiel" button; it
needs a card at its cap, a long list and a wrapping sentence at once, hence one
sighting and no reproduction (it measured on a 390×844 phone just the same).
A second, older defect of the same family sat in the same rule: the list's
wrapper had to be shrinkable to 0 for the list inside it to shrink, so on a
320×568 phone it collapsed and its tabs and rows painted over the name field.
`.score-panel` is therefore `display: contents` on the win card — tabs and list
are the flex items themselves, the tabs keep their height, the list bottoms out
at its own `min-height: 96px`, and below that the card scrolls.
(`min-height: min-content` on the wrapper doesn't work: Chrome counts the list
at its `max-height: 40vh`, not at its floor.) Guarded by
`tests/browser/win-card-layout.mjs`. A fresh row far down the list would be marked
off-screen, so `scrollRowIntoView` centres it; it runs in a `requestAnimationFrame`
because both callers build the list *before* revealing their card, and rects are
all zero while it's still `display: none`.

`tests/logic/percentile.mjs` covers the pure logic (with a localStorage shim,
including the dated storage format and the window rules) and
`tests/browser/win-feedback.mjs` the wiring — seeding, the highlight, the
pre-submit note, entry ages, the window line and the debug block, with every RPC
mocked so the live leaderboard is never written to.
`tests/browser/leaderboard-period.mjs` covers the adaptive tab bucket by bucket
(offered / too thin / everything recent / server without `score_counts`) and
measures the three-tab row down to 320px — three tabs plus "Global 🌐" is the
tightest label row in the app, which is why `.score-tabs` shrinks below 380px. Bundle constraint:
`highscores.js`/`leaderboard.js` are concatenated into one classic script, so
**no top-level name collisions** (that's why the store key is `SCORES_KEY`, not
another `KEY`) and **no `import.meta`**.
