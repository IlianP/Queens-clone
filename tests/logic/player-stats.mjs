// The player card's pure halves: stripLayout() (js/highscores.js), which places
// one dot per game on the time strip, and the network layer's two pieces —
// fetchPlayerStats() and the `games` count fetchTopScores lifts onto each row.
// The global `fetch` is replaced by a scripted mock, so the live project is
// never contacted.
//
// Run: node tests/logic/player-stats.mjs

import { stripLayout, medianOf, STRIP_LANES, STRIP_MIN_GAMES } from '../../js/highscores.js';
import { fetchPlayerStats, fetchTopScores } from '../../js/leaderboard.js';

let failed = 0;
function check(name, ok) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`);
  if (!ok) failed++;
}

// ---------- stripLayout ----------
check('no games → null', stripLayout([]) === null && stripLayout(null) === null);
check('STRIP_MIN_GAMES is 3', STRIP_MIN_GAMES === 3);

// Spieler H from the live data: 28 games, outliers up to 254 s.
const H = [74, 18, 53, 34, 13, 36, 18, 254, 29, 44, 15, 13, 8, 19, 15, 40, 36, 20, 11, 60, 129, 13, 9, 14, 31, 12, 18, 40];
let L = stripLayout(H);
check('one dot per game', L.dots.length === H.length);
check('axis ends at a round number, not at the slowest game', L.axisMax < 254 && L.axisMax % L.step === 0);
check('axis covers the 90th percentile with room', L.axisMax >= 74);
check('outliers past the axis are counted and marked', L.over === H.filter((v) => v > L.axisMax).length && L.over >= 2);
check('…and pinned to the right edge', L.dots.filter((d) => d.over).every((d) => d.x === 1));
check('exactly one best dot, at the fastest game', L.dots.filter((d) => d.best).length === 1 && L.dots.find((d) => d.best).value === 8);
check('positions stay inside 0..1', L.dots.every((d) => d.x >= 0 && d.x <= 1));
check('faster is further left', L.dots.find((d) => d.value === 8).x < L.dots.find((d) => d.value === 40).x);
check('lanes stay within the five rows', L.dots.every((d) => Math.abs(d.lane) <= 2) && STRIP_LANES === 5);
check('ticks start at 0 and step evenly to the axis end',
  L.ticks[0].value === 0 && L.ticks[L.ticks.length - 1].value === L.axisMax &&
  L.ticks.every((tk, i) => i === 0 || tk.value - L.ticks[i - 1].value === L.step));
check('pos() maps the axis to 0..1 and clamps', L.pos(0) === 0 && L.pos(L.axisMax) === 1 && L.pos(10000) === 1);

// Dots that would overlap move to another lane; well-separated ones share the centre.
L = stripLayout([10, 10, 10]);
check('three equal times take three different lanes', new Set(L.dots.map((d) => d.lane)).size === 3);
check('only the first of equal best times is marked best', L.dots.filter((d) => d.best).length === 1);
L = stripLayout([5, 50, 95]);
check('far-apart times all sit on the centre lane', L.dots.every((d) => d.lane === 0));
check('a small field keeps a minimum axis (20 s)', stripLayout([3, 4, 5]).axisMax >= 20);
check('bad values are ignored', stripLayout([5, 'x', NaN, -1, 7]).dots.length === 2);

// A strip over only the latest games (the server sends at most 500) must not
// mark its fastest dot as the all-time best (Codex review on PR #94).
L = stripLayout([100, 120, 140], { best: 10 });
check('sample without the all-time best → no green dot', L.dots.every((d) => !d.best));
L = stripLayout([100, 10, 140], { best: 10 });
check('sample containing the all-time best → that dot is green', L.dots.filter((d) => d.best).length === 1 && L.dots.find((d) => d.best).value === 10);
check('medianOf matches percentile_disc (lower middle)', medianOf([9, 12, 20, 30]) === 12 && medianOf([9, 12, 20, 30, 40]) === 20);
check('medianOf of nothing → null', medianOf([]) === null && medianOf(null) === null);

// ---------- network layer ----------
function installFetch(status, body) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse((init && init.body) || '{}') });
    return { ok: status >= 200 && status < 300, status, statusText: String(status), json: async () => body, text: async () => JSON.stringify(body) };
  };
  return calls;
}
const realFetch = globalThis.fetch;
try {
  let calls = installFetch(200, [{ games: 30, best: 6, median: 14, last_day: '2026-11-29', rank: 6, players: 17, total_games: 539, boards: 24, scores: [12, 14, 6] }]);
  let st = await fetchPlayerStats(8, 'medium', '  Tom ');
  check('player_stats is called with the trimmed name', calls.length === 1 && /\/rpc\/player_stats$/.test(calls[0].url) && calls[0].body.p_name === 'Tom' && calls[0].body.p_size === 8);
  check('numbers come back as numbers', st && st.games === 30 && st.best === 6 && st.median === 14 && st.rank === 6 && st.players === 17 && st.totalGames === 539 && st.boards === 24);
  check('scores array', st && st.scores.join(',') === '12,14,6');
  check('last_day → UTC midnight of that day', st && st.lastDay === Date.UTC(2026, 10, 29));

  calls = installFetch(200, []);
  check('empty name: nothing is even asked', (await fetchPlayerStats(8, 'medium', '  ')) === null && calls.length === 0);
  check('no row (unknown player) → null', (await fetchPlayerStats(8, 'medium', 'Zoe')) === null);
  installFetch(404, { message: 'not found' });
  check('un-migrated server (404) → null', (await fetchPlayerStats(8, 'medium', 'Tom')) === null);
  installFetch(200, [{ games: 0, best: null }]);
  check('a nonsense row → null', (await fetchPlayerStats(8, 'medium', 'Tom')) === null);
  installFetch(200, [{ games: 2, best: 9, median: null, last_day: null, rank: null, players: null, total_games: null, boards: null, scores: null }]);
  st = await fetchPlayerStats(8, 'medium', 'Tom');
  check('missing optional fields stay null / empty', st && st.median === null && st.lastDay === null && st.rank === null && st.scores.length === 0);

  installFetch(200, [
    { name: 'Tom', seconds: 6, hints: 0, mistakes: 0, score: 6, created_at: '2026-12-01T10:00:00Z', per_player: 1, hidden: 29, games: 30 },
    { name: '', seconds: 9, hints: 0, mistakes: 0, score: 9, created_at: '2026-12-01T10:00:00Z', per_player: 1, hidden: 29, games: 1 },
  ]);
  let rows = await fetchTopScores(8, 'medium');
  check('top_scores rows carry `games`', rows && rows[0].games === 30 && rows[1].games === 1);
  installFetch(200, [{ name: 'Tom', seconds: 6, hints: 0, mistakes: 0, score: 6 }]);
  rows = await fetchTopScores(8, 'medium');
  check('a server without the column → games null (no badge)', rows && rows[0].games === null);
} finally {
  globalThis.fetch = realFetch;
}

console.log(failed === 0 ? '\nplayer-stats: all passed' : `\nplayer-stats: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
