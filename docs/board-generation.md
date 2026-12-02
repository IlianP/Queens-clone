# Board generation: styles, mixing, pools

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._ See also `docs/board-styles.md` (the shape-metric yardstick) and `docs/board-sizes.md`.

### Region-growth styles (how a board *looks*)

Difficulty is about techniques; **style is about geometry**, and the two are
independent. `generatePuzzle(N, difficulty, { style })` takes:

- **`organic`** (default) — `growRegions`, a multi-source flood fill claiming one
  cell per step. Amoeba-ish regions with jagged borders. Its `balance` knob
  *equalises* region sizes and is used only by hard, to suppress single-cell
  "free queen" regions.
- **`blocky`** — `growRegionsBlocky`, which annexes a straight **segment** of up
  to `maxRun` cells per step, so borders come out long and straight and regions
  read as rectangles. Instead of `balance` it has `minSize` (a size *floor*, not
  an equaliser: no free single-cell region, but sizes may still diverge) and
  `dominance`/`maxShare` (one designated background region grows to ~35–40% of
  the board on purpose). `makeUnique` takes `minSize` too — without it the
  uniqueness repair whittles a floor-sized region back down to one free cell.
  The grower itself also rejects a board where a region never reached the floor:
  a seed whose free neighbours were all taken by another run (usually a corner)
  never reappears on the frontier and stayed a single cell in ~0.1 % of boards,
  which made `blocky-style.mjs` fail at random in CI.
- **`strips`** (**no longer shipped** — experimental since 2026-10) —
  `growRegionsStrips`, which grows a straight, one-cell-wide **segment through
  each queen** and hands everything left over to one background region. See "The
  strips style" below for the construction and why it was taken out of play.
- **`frame`** — `growRegionsFrame`, which hands the board's **outer ring** to a
  few regions and lets the rest sit landlocked in the middle (screenshot D). It
  inverts blocky's idea of dominance: not one background, but three or four
  peripheral colours with a hierarchy of small ones inside. Two details make the
  look and both are easy to lose — the outer regions claim the **whole ring
  before** the area budget applies, and a placement with more queens on the ring
  than outer regions is **rejected** so `generatePuzzle` draws another. Drop
  either and the boards stay valid, unique and contiguous while quietly ceasing
  to look like anything (`edgeBound` drifts 0.43 → 0.54 and the hit rate falls
  from ~90 % to 15 %). Unlike the others it carries a **size ceiling**: drawn up
  to 10, and only to 9 on easy — see "Mixing the styles".

Measured against boards from another Queens app (transcribed in
`tools/lib/references.mjs` as `REFERENCE`), `blocky` matches screenshots A and B
closely — outline corners, background share, strip-shaped regions, zero
single-cell regions — while `organic` essentially never produces it; `strips`
matches screenshot C, which neither of the others does (see below). Run
`node tools/compare-styles.mjs` for the numbers, `--show <N> <difficulty>` for
example boards. `shotLike` is the A/B signature, `stripLike` the C one,
`frameLike` the D one.

**Before arguing about a new look, read `docs/board-styles.md`.** It is the
yardstick: nine shape metrics (`tools/lib/board-metrics.mjs`), a fixed-scale
signature distance with bands (<0.5 same look, 0.5–1.0 variant, >1.0 different
construction), the play and cost axes, and a step-by-step recipe for evaluating
a candidate. Three things in it are load-bearing and easy to skip:

- **A predicate belongs on a board, not on a mean.** `shotLike`/`stripLike`/
  `frameLike` are per-board reads; the CLI reports hit *rates* over a sample,
  because a style can average just outside a threshold while a third of its
  boards sit inside it (`frame` does exactly that on hard).
- **The repair gets the last word.** `--erosion` measures the signature before
  and after `makeUnique`, and that number is what decides whether a
  construction can deliver its own look. Raw `quilt` is a perfect rectangular
  partition (corners exactly 4.00) and comes out of the repair indistinguishable
  from `blocky`. This is the same wall `strips` hit, which is why
  `makeUniqueStrips` exists.
- **Pool hit rates decide construction vs. tuning.** Scan `levels/` with
  `--pools`: a look an existing style already produces in >5% of boards is a
  knob, one it produces in <1% needs its own grower. Screenshot D scored 0% of
  430 organic boards.
- **A sample can contain the wrong style.** `generatePuzzle` puts fairness above
  style: when the budget runs out its last-resort loop grows *organic* whatever
  was asked for, and at N >= 12 with a small budget that path is reached
  constantly. It therefore returns `grownWith` — the style that actually grew
  the board — and `sampleStyle` drops those rather than averaging them in,
  counting them as `offStyle`. The first 12x12 measurement of `frame` reported
  edgeBound 0.85 for a construction whose raw growth delivers 0.42; it was
  almost entirely organic boards under the wrong name.

`quilt` and `voronoi` are **evaluated but not shipped**: reachable via
`generatePuzzle(N, d, { style })` and listed in `EXPERIMENTAL_GROWERS`, but
`mixFor` / `randomStyle()` never draw them and no pool is built from them. They
are kept as the worked examples behind the erosion rule, and the two ways a
candidate fails are worth remembering because they need opposite fixes: `quilt`
**was** distinct and lost it to `makeUnique` (1.66 raw → 0.31 finished, 81 %
gone), so only a shape-preserving repair like `makeUniqueStrips` could rescue
it; `voronoi` was **never** distinct (0.32 even raw), so no repair would help.
`frame` came out of the same round and passed, so it left that group and is
drawn by the game — see "Region-growth styles" above for the look and "Mixing
the styles" for its size ceiling. `growStyleRaw` is the tooling hook that hands
back a grower's output before the repair touches it — the game never calls it.

**The style does not make a board easier.** All three reference boards rate
*hard* (level 2, naked-single reach 0) under our own solver, and blocky boards
land at ~75% hard / ~25% medium. **Easy is the exception, twice over**: for
blocky, a size floor of 2 collapses the easy yield to ~0%, because easy *is* the
naked single and needs the forced opening the floor removes — so blocky easy
keeps `minSize: 1` (see `BLOCKY_OPTS`) and gets only the straighter borders, not
the no-freebies signature. Don't "fix" that by raising easy's floor; it silently
converts easy into medium. For strips the same mechanism has no escape hatch:
its floor is what *makes* the look, so it has no easy boards at all.

### The strips style (screenshot C)

**Removed from play (2026-10, owner's call): too easy.** The 1-wide segments let
a player strike whole rows and columns at a glance, so every board ran on the
same one-sided reasoning — the technique mix below already said so (confinement
37 % of steps, crowding ~0 %). It is now an *experimental* style like `quilt` /
`voronoi`: still reachable via `generatePuzzle(N, d, { style: 'strips' })`, still
measured (`tools/compare-styles.mjs`, screenshot C, `tests/logic/strips-style.mjs`),
still buildable as a `--style strips` trial bundle, but never drawn by
`stylesFor` / `mixFor`, and no pool holds a strips board (the builder no longer
accepts the style; `tools/verify-levels.mjs` fails a strips tag;
`tests/logic/shipped-styles.mjs` pins it in CI). The pools were refilled to 50
with `generate-levels.mjs --style mixed --top-up`, which keeps every existing
board of a style the bucket still has and generates only the gap. The rest of
this section is the construction's history and still accurate as such — but its
speed no longer carries sizes 13/14, see "Board sizes above 12".

A third screenshot showed something neither style produces: on an 8×8, **seven of
the eight colours were straight one-cell-wide segments** (one 1×5, two 1×2, two
1×3, two 1×4) and the eighth was a single amorphous background covering **64%**
of the grid. That is not "blocky with longer runs" — scanned across the 1760
boards the pools held before this style existed, "N-1 regions are strips" was
true of **0.15% of blocky boards and of no organic board at all**, and the
observed maximum strip share was 0.80·N against the screenshot's 0.875·N. A rare
draw of an existing style is a tuning question; a shape that never appears is a
construction question, which is why `growRegionsStrips` exists rather than
another knob on `growRegionsBlocky`.

It inverts the usual job. The other two decide where borders run; this one
decides how much board is *not* a border:

1. seed every region at its queen, pick one at random to be the background,
2. grow each of the other N-1 into a straight segment along one axis, round-robin
   to per-strip caps drawn around a mean (so lengths come out mixed, like the
   screenshot's 2,2,3,3,4,4,5), and
3. give every remaining cell to the background.

**The invariant that makes it cheap**: the background is "every cell no strip
claimed", so it is contiguous exactly when the still-free cells plus its own seed
stay connected. Checking that after each single claim turns "grow a board, test
it, throw it away" into a local veto — the build success rate goes from ~10% to
~100%, and it is why this grower has no retry loop.

**It needs its own uniqueness repair.** `makeUnique` buys uniqueness by moving a
cell into an *arbitrary* neighbouring region, which bends a segment into an L and
destroys the whole point. `makeUniqueStrips` kills an alternate solution the same
way — every solution holds exactly one queen per region, so a second S2 queen in
any region invalidates S2 — but only via two shape-preserving moves: **grow** (a
background cell that continues a strip's line joins that strip; tried first
because it makes the board tighter) and **shrink** (a strip's end cell goes to the
background). Routing strips back through `makeUnique` would still produce valid,
unique, fair boards — they would just quietly stop looking like this, which is
exactly what `tests/logic/strips-style.mjs` fails on.

Three consequences worth knowing before tuning anything:

- **No easy boards, ever.** With a floor of 2 no colour is down to its last cell
  at the start, so the opening is always a line↔region confinement (medium) and
  the naked-single reach is 0. Not one easy board in ~60k sampled across every
  size. `generatePuzzle` still answers an easy request — honestly rated one level
  up — and the pool builder and `randomStyle()` simply don't ask.
- **It shifts which technique a board runs on.** Driving 8×8 boards to completion
  with `computeHint` and classifying each step: confinement is 37% of strips
  steps against 20–26% for organic/blocky, while crowding drops to ~0%. The
  style's geometry *is* "region = subset of a line", which is what that technique
  reads.
- **It is ~20× faster than the others at size 12** (~0.1 s per accepted hard
  board against blocky's ~2 s), because so much of the board is one region that
  uniqueness comes almost for free. That speed is what *made* sizes above 12
  exist; since the removal they are paid for offline by blocky instead.

`stripCoverage(N)` tapers how much board the strips claim (0.55 at N≤9 down to
0.36). It is a speed knob as much as a look one, and the taper is **not** what
makes big boards look sparse — the construction is. Measured per accepted hard
board:

| N  | coverage 0.36 | 0.42 | 0.50 |
|----|---------------|------|------|
| 12 | 61 ms, share 0.73 | 118 ms, 0.71 | 240 ms, 0.70 |
| 14 | 1.2 s, share 0.74 | 1.5 s, 0.73 | 3.0 s, 0.70 |

Asking for more coverage buys ~4 points of background share for 3–4× the time,
because 1-wide strips block each other and simply cannot cover much of a big
board. Don't re-litigate it by raising the floor; a denser big board needs a
different construction, not a bigger number. So the *look* is held (one dominant
background, N-1 straight segments), not the screenshot's exact 64%, and a 14×14
reads sparser than the 8×8 it came from.

### Mixing the styles (what the pools actually serve)

The styles are **not** an either/or: `generate-levels.mjs --style mixed` fills
each bucket with an even split of every style that bucket has (`mixFor`), so ONE
pool file serves every look. That is deliberately *not* a coin flip per game —
`drawLevel`'s shuffle bag hands the pool out evenly and without repeats, so a
session alternates instead of dealing five of one look in a row. Nothing in
`js/levels.js` changed for this: a mixed pool is just a pool.

`mixFor` has two exceptions, both facts about the styles rather than
preferences: from **size 13** up it is blocky alone (organic takes ~70 s per
13×13 board, ~170 s at 14), and **`frame` stops at size 10 — 9 on easy**.

That last ceiling is a *cost* ceiling, not a shape one, and the distinction
matters if you ever want to raise it. The construction keeps delivering the look
at every size (raw growth gives `edgeBound` 0.38–0.43 even at 14×14); what gives
out is the **uniqueness repair** on a board full of landlocked small regions.
Measured per accepted hard board: 11 ms at 8, 1.0 s at 10, 15 s at 11, nothing
inside a sane budget from 12. Easy stops a size earlier again for a different
reason — easy *is* the forced naked-single opening and frame's big outer regions
leave few of them, so an easy board costs ~2 s at 9×9 but ~47 s at 10×10 (2
boards in 94 s), far too slow to fill a bucket. The constants are
`FRAME_MAX_SIZE` / `FRAME_MAX_EASY_SIZE` in `main.js` and `FRAME_MAX_FROM` /
`FRAME_MAX_EASY_FROM` in `generate-levels.mjs`; `tests/logic/frame-style.mjs`
reads both out of the sources and fails if they drift apart.

**The pool builder now gives up loudly rather than spinning.** A style that
cannot produce its share of a bucket used to loop forever, printing the same
count — the build looks busy rather than stuck. With a fourth style whose
viability depends on size that stopped being hypothetical, so `fillBucket` exits
non-zero when nothing has been kept for ten minutes and says to fix `mixFor`
rather than wait it out.

Each mixed entry carries a `"t": "organic" | "blocky" | "frame"` tag (pools built before 2026-10 also had `"strips"`; none is left). It is
**provenance only** — `decodePuzzle` ignores unknown fields and the game never
reads it; `verify-levels.mjs` uses it to print the real split per bucket, so the
even split is checked rather than claimed. Untagged pools stay valid (format `v`
is still 1), which is why the single-style trial pools need no rebuild.

Live generation mixes too: `randomStyle(N, difficulty)` in `main.js` draws from
`stylesFor(...)`, the same rule `mixFor` applies, and the style rides along to the
worker (`generator.worker.js` forwards it). Without that, the rare board that
misses the pool would always arrive in one fixed look — the one moment a player
would notice the inconsistency. `build-artifact.mjs` overrides exactly that one
line (`const pool = stylesFor(N, difficulty);`) for its single-style trial
bundles, so a rename fails the build instead of silently shipping a mixed bundle.

**Easy is the asymmetric case.** Blocky easy is *not* visually distinctive (the
size floor that creates the look is off there, see above) and carries ~50 % more
single-cell freebie regions than organic easy. Mixing it in is therefore close to
cosmetic on that difficulty — if easy ever feels too generous, dropping blocky
from the easy buckets is the first knob, not the region-growth parameters.

The single-style pools (`levels/*-blocky.json`, 22 buckets × 30) stay around as
the A/B reference and are inert: `drawLevel` only ever asks for
`<N>-<difficulty>.json`. `tests/logic/blocky-style.mjs` and
`tests/logic/strips-style.mjs` guard uniqueness, fairness (hint-solvable),
contiguity and each style's own signature (blocky: the size floor; strips: that
exactly one region is not a strip); they share their board checks via
`tests/logic/lib/board-checks.mjs`. `tools/verify-levels.mjs` covers every pool file,
since it reads each bucket's size/difficulty from the file rather than its name.

Blocky generation is faster than organic at every size (12×12 hard: ~2 s per
accepted board) and strips is faster again (~0.1 s), so a mixed rebuild costs
well under a full organic one — the 22-bucket organic+blocky build measured
~51 min, almost all of it the organic halves, and those still dominate.

A pool build is long enough to invite a background watchdog; if you write one,
do **not** poll with `until ! pgrep -f "generate-levels"`. `pgrep -f` matches
full command lines, so the watchdog's own shell — which contains that string —
matches itself and the loop never exits. It leaves a task "running" for hours
after the build finished. Match on the output file instead (e.g. `until grep -q
"done in" out.log`), or just read the file when the build's own task notifies.

### Precomputed level pools

`newGame()` tries `drawLevel(N, difficulty)` from `js/levels.js` first: a
random pool entry with a random D4 symmetry applied — all 8 rotations/mirrors
preserve the rules, uniqueness, and difficulty rating, and colours are shuffled
at render time anyway, so stored shapes aren't recognisable. Live worker
generation stays as the fallback whenever `drawLevel` resolves `null` (missing
or invalid pool), so the game never depends on the pools existing. **Sizes 12 and
up are hard-only**: an easy/medium board that size (solvable by naked-single /
line↔region techniques) is vanishingly rare, so the UI locks difficulty to
*Schwer* from 12 up (`applyDifficultyConstraint` in `main.js`),
`generate-levels.mjs` builds only the `<N>-hard` bucket there (`difficultiesFor`
/ `HARD_ONLY_FROM`), and no `12-easy`/`12-medium` pools exist. The
in-session no-repeat shuffle-bag is memory-only by design — this project
persists preferences, never game state. Constraints on `js/levels.js` (it is
concatenated into the classic-script Artifact bundle): **no `import.meta`**
(the pool fetch URL is page-relative instead) and no top-level name collisions.
`tools/build-artifact.mjs` embeds the pools as the `__QUEENS_LEVELS__` global,
which `drawLevel` checks before fetching — keep that handshake in sync.
