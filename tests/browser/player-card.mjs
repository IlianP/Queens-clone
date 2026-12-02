// The player card and the "×N" badge, as the player sees them.
//
//   python3 -m http.server 8000
//   node tests/browser/player-card.mjs
//
// A tap on a named player in a GLOBAL list opens their card (player_stats,
// docs/leaderboard-setup.sql 5d; the numbers themselves are pinned in
// tests/sql/player-stats.sql and the strip maths in tests/logic/player-stats.mjs).
// This checks the surfaces:
//
//   1. a named row's name is a button with an accessible label, an anonymous
//      row's is plain text, and a player with several games carries "×N";
//   2. the card opens, shows the three tiles, the strip with one dot per game
//      and the foot line, and closes by ✕, by the backdrop and by Escape —
//      leaving the Bestenliste open behind it;
//   3. a player with fewer than three games gets the short line, no strip;
//   4. an un-migrated server (player_stats 404) ends in a quiet line, no error;
//   5. it fits a 320px phone in the longest packs, without sideways overflow,
//      and a badge never squeezes the name next to it away.
//
// Every RPC is stubbed; nothing here talks to the live project.
import { stubStats } from './board-helpers.mjs';

const PLAYWRIGHT = '/opt/node22/lib/node_modules/playwright/index.js';
const CHROMIUM = '/opt/pw-browsers/chromium';
const BASE_URL = process.env.BASE_URL || 'http://localhost:8000';

let failed = false;
const check = (msg, ok, extra = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}${extra ? ` ${extra}` : ''}`);
  if (!ok) failed = true;
};

const row = (name, score, games) => ({
  name, seconds: score, hints: 0, mistakes: 0, score,
  created_at: '2026-11-01T10:00:00Z', per_player: 1, hidden: 40, games,
});
const ROWS = [row('Tom', 6, 30), row('', 7, 1), row('Una', 9, 1), row('Kai', 12, 2)];
const TODAY = new Date().toISOString().slice(0, 10);
const TOM = { games: 30, best: 6, median: 14, last_day: TODAY, rank: 1, players: 3, total_games: 539, boards: 24,
  scores: [12, 14, 14, 33, 28, 30, 14, 14, 18, 10, 8, 10, 6, 9, 14, 23, 10, 7, 8, 8, 21, 6, 14, 18, 12, 6, 28, 22, 23, 20] };
// More games than scores sent (the server's 500 cap, scaled down): the sample
// lacks the all-time best of 3 s, so nothing may be green, the dashed line is the
// SAMPLE's median and a caption names the sample.
const KAI = { games: 40, best: 3, median: 5, last_day: '2026-11-20', rank: 3, players: 3, total_games: 40, boards: 1,
  scores: [20, 22, 24, 26, 28] };
const UNA = { games: 1, best: 9, median: 9, last_day: '2026-09-01', rank: 2, players: 3, total_games: 1, boards: 1, scores: [9] };

const pw = (await import(PLAYWRIGHT)).default;
const browser = await pw.chromium.launch({ executablePath: CHROMIUM });

async function openGlobal({ locale, width, stats = true }) {
  const page = await browser.newPage({ viewport: { width, height: 760 }, locale });
  await stubStats(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    localStorage.setItem('queens-clone-settings', JSON.stringify({
      size: 8, difficulty: 'medium', quickMode: true, introAnimation: false }));
    localStorage.setItem('queens-clone-tutorial', 'seen');
  });
  const asked = [];
  await page.route('**/rest/v1/**', (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes('player_stats')) {
      const name = JSON.parse(req.postData() || '{}').p_name;
      asked.push(name);
      if (!stats) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"message":"not found"}' });
      const body = name === 'Tom' ? [TOM] : name === 'Una' ? [UNA] : name === 'Kai' ? [KAI] : [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    let body = [];
    if (url.includes('top_scores')) body = ROWS;
    if (url.includes('score_counts')) body = [{ total: 120, recent: 0 }];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(BASE_URL + '/index.html');
  await page.waitForSelector('.cell', { timeout: 15000 });
  await page.click('#open-leaderboard');
  await page.waitForSelector('#leaderboard-overlay:not([hidden])', { timeout: 5000 });
  await page.click('#lb-tab-global');
  await page.waitForFunction((n) => document.querySelectorAll('#lb-scores .score-row').length === n,
    ROWS.length, { timeout: 8000 });
  return { page, errors, asked };
}

const cardOpen = (page) => page.$eval('#player-overlay', (e) => !e.hidden);

try {
  // --- 1 + 2 ------------------------------------------------------------------
  {
    const { page, errors, asked } = await openGlobal({ locale: 'de-DE', width: 390 });
    const rows = await page.$$eval('#lb-scores .score-row', (rs) => rs.map((r) => ({
      btn: !!r.querySelector('.score-name-btn'),
      label: r.querySelector('.score-name-btn')?.getAttribute('aria-label') || '',
      name: r.querySelector('.score-name').textContent,
      badge: r.querySelector('.score-games')?.textContent || null,
    })));
    check('a named row\'s name is a button', rows[0].btn && rows[2].btn && rows[3].btn);
    check('…labelled for screen readers', rows[0].label === 'Statistik von Tom', `"${rows[0].label}"`);
    check('an anonymous row stays plain text', !rows[1].btn && rows[1].name === 'Anonym');
    check('.score-name still holds only the name', rows[0].name === 'Tom');
    check('a player with 30 games carries "×30"', rows[0].badge === '×30');
    check('…one with a single game carries none', rows[2].badge === null && rows[1].badge === null);
    check('two games: "×2"', rows[3].badge === '×2');

    await page.click('#lb-scores .score-row:nth-child(1) .score-name-btn');
    await page.waitForSelector('#player-body:not([hidden])', { timeout: 5000 });
    const card = await page.evaluate(() => ({
      name: document.getElementById('player-name').textContent,
      place: document.getElementById('player-place').textContent,
      games: document.getElementById('player-games').textContent,
      gamesSub: document.getElementById('player-games-sub').textContent,
      best: document.getElementById('player-best').textContent,
      typical: document.getElementById('player-typical').textContent,
      dots: document.querySelectorAll('#player-strip .player-dot').length,
      bestDots: document.querySelectorAll('#player-strip .player-dot.best').length,
      median: document.querySelector('#player-strip .player-strip-median-label')?.textContent || '',
      stripShown: !document.getElementById('player-strip-wrap').hidden,
      few: !document.getElementById('player-few').hidden,
      foot: document.getElementById('player-foot').textContent,
      note: !document.getElementById('player-strip-note').hidden,
    }));
    check('the server was asked for Tom', asked[0] === 'Tom');
    check('card: name and place', card.name === 'Tom' && /^Platz 1 von 3 Spielern/.test(card.place), `"${card.place}"`);
    check('card: games here and in total', card.games === '30' && card.gamesSub === '539 insgesamt');
    check('card: best and typical time', card.best === '0:06' && card.typical === '0:14');
    check('strip: one dot per game, one best', card.stripShown && !card.few && card.dots === 30 && card.bestDots === 1);
    check('strip: the typical-time line is labelled', card.median === 'typisch 0:14');
    check('strip: a full sample has no caption', !card.note);
    check('foot: last played and boards', /^Zuletzt gespielt heute · spielt auf 24 Brettern$/.test(card.foot), `"${card.foot}"`);

    await page.click('#player-close');
    check('✕ closes the card', !(await cardOpen(page)));
    check('…and the Bestenliste stays open', await page.$eval('#leaderboard-overlay', (e) => !e.hidden));

    await page.click('#lb-scores .score-row:nth-child(1) .score-name-btn');
    await page.waitForSelector('#player-overlay:not([hidden])');
    await page.mouse.click(195, 20); // the backdrop above the bottom sheet
    check('a tap on the backdrop closes it', !(await cardOpen(page)));

    await page.click('#lb-scores .score-row:nth-child(1) .score-name-btn');
    await page.waitForSelector('#player-overlay:not([hidden])');
    await page.keyboard.press('Escape');
    check('Escape closes only the card', !(await cardOpen(page)) && (await page.$eval('#leaderboard-overlay', (e) => !e.hidden)));

    // --- 3: few games
    await page.click('#lb-scores .score-row:nth-child(3) .score-name-btn');
    await page.waitForSelector('#player-body:not([hidden])', { timeout: 5000 });
    const few = await page.evaluate(() => ({
      strip: !document.getElementById('player-strip-wrap').hidden,
      few: document.getElementById('player-few').hidden ? null : document.getElementById('player-few').textContent,
      typical: document.getElementById('player-typical').textContent,
      sub: document.getElementById('player-games-sub').textContent,
    }));
    check('one game: no strip, the short line instead', !few.strip && few.few === 'Bisher eine Partie auf diesem Brett.');
    check('…no typical time yet', few.typical === '–');
    check('…and "nur hier" for a one-board player', few.sub === 'nur hier');
    await page.click('#player-close');

    // --- 3b: a sample of the latest games only
    await page.click('#lb-scores .score-row:nth-child(4) .score-name-btn');
    await page.waitForFunction(() => document.getElementById('player-name').textContent === 'Kai' &&
      !document.getElementById('player-body').hidden, null, { timeout: 5000 });
    const part = await page.evaluate(() => ({
      green: document.querySelectorAll('#player-strip .player-dot.best').length,
      dots: document.querySelectorAll('#player-strip .player-dot').length,
      note: document.getElementById('player-strip-note').hidden ? null : document.getElementById('player-strip-note').textContent,
      line: document.querySelector('#player-strip .player-strip-median-label')?.textContent || '',
      tile: document.getElementById('player-typical').textContent,
    }));
    check('partial sample: no green dot when the best is not in it', part.green === 0 && part.dots === 5);
    check('…a caption names the sample', part.note === 'Die letzten 5 Partien', `"${part.note}"`);
    check('…the line is the sample median, the tile the all-time one', part.line === 'typisch 0:24' && part.tile === '0:05');
    check('no page errors', errors.length === 0, errors[0] || '');
    await page.close();
  }

  // --- 4: un-migrated server ---------------------------------------------------
  {
    const { page, errors } = await openGlobal({ locale: 'de-DE', width: 390, stats: false });
    await page.click('#lb-scores .score-row:nth-child(1) .score-name-btn');
    await page.waitForFunction(() => /nicht erreichbar/.test(document.getElementById('player-status').textContent), null, { timeout: 8000 });
    check('a 404 ends in a quiet line', await page.$eval('#player-body', (e) => e.hidden));
    check('…without page errors', errors.length === 0, errors[0] || '');
    await page.close();
  }

  // --- 5: narrow phones, long packs ------------------------------------------
  for (const locale of ['fr-FR', 'ru-RU', 'pt-BR', 'es-ES']) {
    const { page } = await openGlobal({ locale, width: 320 });
    // The badge must not squeeze the name away (found on ru at 320px: 0 px).
    const nameW = await page.$eval('#lb-scores .score-row:nth-child(1) .score-name', (n) => n.getBoundingClientRect().width);
    check(`[${locale}] a name with a badge keeps its width at 320px`, nameW >= 30, `(${Math.round(nameW)} px)`);
    await page.click('#lb-scores .score-row:nth-child(1) .score-name-btn');
    await page.waitForSelector('#player-body:not([hidden])', { timeout: 5000 });
    const fit = await page.evaluate(() => {
      const card = document.querySelector('.player-card').getBoundingClientRect();
      const inside = [...document.querySelectorAll('.player-card *')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.width === 0 || (r.left >= card.left - 1 && r.right <= card.right + 1);
      });
      const tiles = [...document.querySelectorAll('.player-tile')].every((t) => t.scrollWidth <= t.clientWidth + 1);
      return { inside, tiles, page: document.documentElement.scrollWidth <= innerWidth, h: card.height, vh: innerHeight };
    });
    check(`[${locale}] the card fits 320px`, fit.inside && fit.tiles && fit.page, JSON.stringify(fit));
    check(`[${locale}] …and the screen height`, fit.h <= fit.vh);
    await page.close();
  }
} finally {
  await browser.close();
}

console.log(failed ? '\nplayer-card: FAILED' : '\nplayer-card: all passed');
process.exit(failed ? 1 : 0);
