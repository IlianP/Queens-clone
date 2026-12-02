# Testing a branch on mobile

_Moved verbatim out of `CLAUDE.md` (which now keeps only the short rules and a pointer here). Everything below is still current unless it says otherwise._

### Testing a branch on mobile (always offer this)

This is a visual, touch-first game, so **whenever proposing how to test a branch,
always include a way to test it on a phone** — don't only give localhost steps,
and don't make the user ask for it again. The established, working method:
bundle the branch into **one self-contained HTML file and publish it as an
Artifact**, then hand over the link (the user opens it on their phone before
creating/merging a PR).

Because the app is multi-file ESM **plus a Web Worker**, and an Artifact must be
a single self-contained file under a strict CSP, bundle it (don't hand-write a
copy) — the reproducible builder lives in git history for this branch
(`build-artifact.mjs`): it concatenates the real sources in dependency order
(`settings → audio → voice → solver → generator → levels → highscores → game →
hint → leaderboard → stats → main`, stripping `import`/`export` — the strip handles multi-line
imports and a post-strip guard throws if any survive), inlines the `levels/`
pools as the `__QUEENS_LEVELS__` global (the Artifact CSP blocks fetch, so the
online leaderboard is disabled in the Artifact and it runs local-only),
rebuilds the worker as a **classic Blob-URL worker** (module workers and
external URLs are CSP-blocked; the game's own fallback covers a sandbox that
blocks blob workers too), and **prepends `<meta charset="utf-8">`** so the
German text + emoji don't mojibake. Verify the bundle in a mobile-sized
Playwright viewport (Chromium at `/opt/pw-browsers`) before publishing.

`--style` defaults to `mixed` — the bundle then behaves exactly like the site,
because the shipped pools already hold both looks. `--style organic|blocky`
builds a **single-style trial** bundle instead: it embeds the
`levels/<N>-<difficulty>-<style>.json` pools under the plain keys `drawLevel`
looks up, and pins live generation by overriding `randomStyle()` in `main.js`
(every generation path routes through it). The override is guarded and throws if
that function moves, so a rename can't silently ship a mixed bundle under a
single-style name.

When driving the bundle with Playwright, wait for the intro reveal to finish
(`.board` loses `intro-revealing` *and* a cell has `data-state`) before reading
or tapping — `openGame` in `tests/browser/board-helpers.mjs` already does; a
fixed `waitForTimeout` after "Neues Spiel" does not, and reads back `undefined`.
